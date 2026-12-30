import { historyCutoff } from './history';
import { draftTags } from './draft-tags';
import { externalActive, runFollowUp } from './ai';
import { CLASSIFY_WAIT_DAYS, NEEDS_KIND_SQL } from './sent-kinds';
import { guardInventedFigures } from './ai/guard';
import { DemoAI } from './ai/demo-ai';
import { incompleteParts } from './placeholders';
import { audit } from './audit';
import { q, tx } from './db';
import { isTeamAddress, normEmail, uniq } from './email';
import type { MessageRow, ThreadRow } from './inbox';
import { getSendConfig } from './settings';
import { budapestDay } from './time';
import { addBudapest, budapestParts } from './tz';
import { optedOutAmong } from './optout';

/** Budapesti munkanapok (H–P) száma a `from` napja UTÁN, a `to` napjáig bezárólag. Ünnepnapokat nem ismer. */
export function workdaysBetween(from: Date, to: Date): number {
  let n = 0;
  let d = from;
  const end = budapestDay(to);
  for (let i = 0; i < 400; i++) {
    d = addBudapest(d, { days: 1 });
    if (budapestDay(d) > end) break;
    const wd = budapestParts(d).wd;
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export const FOLLOWUP_WORKDAYS = () => Number(process.env.FOLLOWUP_WORKDAYS ?? 3);
export const FOLLOWUP_MAX_IN_ROW = 2;
/**
 * Proaktív fejlesztő-megkeresés (Dani 2026-12-20: „Utánkövetés 5. és 12. nap”): amíg a fejlesztő nem válaszolt, az első
 * emlékeztető az első küldés utáni 5., a második a 12. naptári napon készül (legfeljebb kettő, V1.8 5.). Tervezet, jóváhagyással.
 */
export const DEV_FOLLOWUP_DAYS = [5, 12] as const;
const DAY_MS = 86_400_000;

/**
 * Utánkövetés: ha a szál utolsó levele a miénk, és N munkanapja nem jött rá válasz, utánkövető TERVEZET készül
 * (soha nem küldi el magától). Egy kimenő levélhez legfeljebb egy; egymás után legfeljebb kettő, új bejövő levél nullázza.
 */
export async function createFollowUps(now = new Date()): Promise<{ created: number }> {
  const min = FOLLOWUP_WORKDAYS();
  const cands = await q<{ id: string; sent_at: string; followup_count: number; dev_first_sent: string | null }>(`
    SELECT t.id, m.sent_at, t.followup_count, dev.first AS dev_first_sent
      FROM mail_threads t JOIN mail_messages m ON m.id = t.last_message_id
      -- általunk kezdeményezett fejlesztő-megkeresés, amelyre még nem jött válasz → 5. / 12. naptári nap (nem 3 munkanap)
      CROSS JOIN LATERAL (SELECT min(o.sent_at) AS first FROM dev_outreach o WHERE o.provider_thread_id = t.provider_thread_id AND o.status = 'elkuldve') dev
    WHERE m.direction = 'out' AND t.category = 'normal' AND t.state = 'megvalaszolva' AND t.hidden_at IS NULL AND NOT t.internal   -- törölt / belső levelezésre nincs (2026-12-20)
      AND t.followup_for_message_id IS DISTINCT FROM t.last_message_id AND t.followup_count < $2
      AND m.sent_at < $1::timestamptz - interval '1 day' AND m.sent_at > $1::timestamptz - interval '14 days'
      -- csak arra, amit a határidő után küldtünk, vagy amit az app már ismert, amikor kiment (az utólag behozott régi levelezésre nem)
      AND (m.sent_at >= $3 OR t.created_at <= m.sent_at + interval '1 hour')
      AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv')
      -- Dani 2026-12-17 (2A): elutasítás vagy köszönő / „átnézzük” levél után nincs emlékeztető (magától vagy kézzel küldve)
      AND NOT EXISTS (SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts d ON d.id = a.draft_id
                       WHERE j.provider_message_id = m.provider_message_id AND coalesce(a.auto_category, d.auto_category) IN ('elutasitas', 'koszono', 'nemleges', 'lezaras', 'build_elobb', 'folytatas'))   -- build_elobb: a labda náluk van (2026-12-22)
      -- Dani 2026-12-20: a Gmailből / kézzel küldött levelünket a Claude sorolja be – elutasítás / köszönő / nemleges / lezáró után sincs emlékeztető
      AND coalesce(m.sent_kind, '') NOT IN ('elutasitas', 'koszono', 'nemleges', 'lezaras')
      -- QA 2. rész (2026-12-20): a tesztelés utáni „most nem folytatjuk” visszajelzés után nincs emlékeztető
      AND NOT EXISTS (SELECT 1 FROM qa_feedback f WHERE f.thread_id = t.id AND f.verdict = 'nem_folytatjuk' AND f.created_at <= m.sent_at)
      -- amíg nincs besorolva (külső AI módban a Claude kétóránként sorol), legfeljebb ${CLASSIFY_WAIT_DAYS} napig várunk vele
      AND NOT ($4 AND m.sent_at > $1::timestamptz - interval '${CLASSIFY_WAIT_DAYS} days' AND ${NEEDS_KIND_SQL})
      -- a még nem esedékes fejlesztő-megkeresés ne foglalja a helyet a többi elől
      AND (dev.first IS NULL OR dev.first <= $1::timestamptz - ($5::int[])[t.followup_count + 1] * interval '1 day')
    ORDER BY m.sent_at LIMIT 20`, [now, FOLLOWUP_MAX_IN_ROW, await historyCutoff(), externalActive(), [...DEV_FOLLOWUP_DAYS]]);
  const cfg = await getSendConfig();
  let created = 0;
  for (const c of cands) {
    const wd = workdaysBetween(new Date(c.sent_at), now);
    const devDays = c.dev_first_sent ? Math.floor((now.getTime() - new Date(c.dev_first_sent).getTime()) / DAY_MS) : null;
    if (devDays !== null) {
      const due = DEV_FOLLOWUP_DAYS[c.followup_count];
      if (due === undefined || devDays < due) continue;
    } else if (wd < min) continue;
    const msgs = await q<MessageRow & { thread_subject: string }>(`SELECT m.*, t.subject AS thread_subject FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE m.thread_id = $1 ORDER BY m.sent_at, m.created_at`, [c.id]);
    const lastOut = msgs[msgs.length - 1];
    const subjectT = msgs[0]?.thread_subject ?? lastOut.subject;
    const input = {
      subject: subjectT, ourAddress: cfg.fromAddress, today: budapestDay(now), workdaysWaiting: wd,
      messages: msgs.slice(-6).map((m) => ({ direction: m.direction, from: m.from_addr, fromName: m.from_name, sentAt: new Date(m.sent_at), bodyText: m.body_text.slice(0, 4000), isAutomated: m.is_automated, attachments: m.attachments })),
    };
    const f = await runFollowUp(input, c.id);
    let g = guardInventedFigures(f.value.body, [subjectT, ...msgs.map((m) => m.body_text)], f.value.lang);
    // V1.8: kitöltetlen résszel nem készül utánkövetés – helyette a rögzített, teljes utánkövető szöveg (tartalék)
    if (incompleteParts(g.body).length) {
      const fb = await new DemoAI().followUp(input);
      f.value = fb; f.fallback = true;
      g = { body: fb.body, replaced: [] };
    }
    const ok = await tx(async (cx) => {
      const t = (await cx.query<ThreadRow & { followup_for_message_id: string | null; followup_count: number; category: string }>('SELECT * FROM mail_threads WHERE id = $1 FOR UPDATE', [c.id])).rows[0];
      // újraellenőrzés a zár alatt (közben jöhetett levél, vagy valaki lezárta)
      if (!t || t.last_message_id !== lastOut.id || t.state !== 'megvalaszolva' || t.followup_for_message_id === lastOut.id || t.followup_count >= FOLLOWUP_MAX_IN_ROW) return false;
      if ((await cx.query(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [c.id])).rowCount) return false;
      const ours = new Set([normEmail(cfg.fromAddress), normEmail(cfg.bccAddress)]);
      const to = uniq(lastOut.to_addrs.map(normEmail)).filter((x) => !ours.has(x) && !isTeamAddress(x));   // belső (csapat) levélre nincs utánkövetés
      const cc = uniq(lastOut.cc_addrs.map(normEmail), to).filter((x) => !ours.has(x) && !isTeamAddress(x));   // a BCC-t soha nem másoljuk át
      if (!to.length) {
        // csak csapatnak / saját címre ment – ezt a levelet lezártnak jelöljük, különben 5 percenként újra sorra kerülne (2026-12-20, átnézés)
        await cx.query(`UPDATE mail_threads SET followup_for_message_id = $2 WHERE id = $1`, [c.id, lastOut.id]);
        return false;
      }
      // leiratkozott címzettnek nincs utánkövetés (másolatból is kimarad)
      const out = new Set(await optedOutAmong([...to, ...cc]));
      if (to.some((x) => out.has(x))) {
        // ezt a levelet „lezártnak” jelöljük, hogy a következő körökben ne kerüljön újra sorra
        await cx.query(`UPDATE mail_threads SET followup_for_message_id = $2 WHERE id = $1`, [c.id, lastOut.id]);
        return false;
      }
      cc.splice(0, cc.length, ...cc.filter((x) => !out.has(x)));
      const subject = /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`;
      const d = await cx.query<{ id: string }>(
        `INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, reply_all, risk_flags, risk_note, source, ai_fallback, guarded, tags)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,'{}','', 'utankovetes', $9, $10, $11) RETURNING id`,
        [c.id, lastOut.id, f.value.lang, f.value.summary, subject, g.body, to, cc, f.fallback, JSON.stringify(g.replaced), draftTags(g.body)]);
      await cx.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, $3, $4, false)`, [d.rows[0].id, g.body, to, cc]);
      await cx.query(`UPDATE mail_threads SET state = 'valaszra_var', state_overridden = false, priority_reason = $2, followup_for_message_id = $3,
                        followup_count = followup_count + 1, updated_at = now() WHERE id = $1`,
        [c.id, devDays !== null ? `Utánkövetés: ${devDays} napja nem jött válasz a megkeresésünkre.` : `Utánkövetés: ${wd} munkanapja nem jött válasz a levelünkre.`, lastOut.id]);
      await audit({ action: 'followup_created', entityType: 'draft', entityId: d.rows[0].id, details: { threadId: c.id, workdays: wd, devDays, ai: f.provider, fallback: f.fallback } }, cx);
      return true;
    });
    if (ok) created++;
  }
  return { created };
}
