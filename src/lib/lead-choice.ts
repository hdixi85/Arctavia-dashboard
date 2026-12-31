import { audit } from './audit';
import { cancelCoach, requestCoach } from './coach';
import { q, q1 } from './db';
import { legalTerms, moneyOffer } from './draft-tags';
import { isFreeMailDomain } from './email';
import { ConflictError } from './errors';
import { unseenInMailbox } from './inbox';
import { createProject, trashProject } from './projects';
import { decide, latestScore } from './publisher-score';
import { approveAndSend } from './send';
import { emailStopped } from './stops';

/**
 * Kiemelt lehetőségek húzása (Dani 2026-12-25, az állapotlista-szálon át: „huzassal valszthatnam ki h elutasitjuk vagy nem es felvesszuk a projectekbe”, „1 oke 2. Igen”):
 *  - jobbra: érdekel – a játék a Játékok közé kerül (Dani 2026-12-29; előtte rögtön Asztalon-projekt lett, ezért telt meg az Asztal). NEM „Kell”.
 *    Az Asztalra csak a teszt utáni „Továbbvisszük”, a „Kell” utáni „Asztalra” gomb vagy a kézi felvétel teszi (desk: true).
 *  - balra: elutasítás – valódi levél megy a fejlesztőnek, 1 óra visszavonható várakozás után. Ha nincs kész, teljes elutasító tervezet, most semmi nem megy ki:
 *    a Claude megírja, és az 1 óra az elkészültétől indul (értesítéssel). A „Nem kell” döntés csak a levél kimenetelekor rögzül, így a visszavonás nyom nélküli.
 * A küldés a szokásos jóváhagyás + küldés útvonalon megy (vészleállítás, kitöltetlen rész, leiratkozott címzett, friss levél ellenőrzése). Csak admin.
 */
export const REJECT_DELAY_MIN = 60;   // Dani 2026-12-31: „A” – gyors húzogatásnál könnyű mellényúlni, ezért 10 perc helyett 1 óra
export type LeadChoice = 'tovabb' | 'elutasit';
export type LeadState = { choice: LeadChoice; status: string; text: string; undo: boolean;
  /** már kiment elutasítás: továbbvihető */ again?: boolean };
type Who = { id: string; role: string };
type Row = { id: string; thread_id: string; user_id: string; choice: LeadChoice; status: string; project_id: string | null; project_created: boolean; coach_request_id: string | null;
  draft_id: string | null; draft_version: number | null; last_message_id: string | null; prev_category: string | null; execute_at: string | null; result: string };

const REJECT_TEXT = 'Írj udvarias elutasító választ erre a játékbeküldésre: köszönd meg a beküldést, írd meg, hogy most nem illik a kiadói portfóliónkba, és kívánj sok sikert. '
  + 'Okot, pontszámot, összeget, ígéretet ne írj, anyagot vagy adatot ne kérj be. Szabályt ebből ne javasolj.';
export const LIVE_SQL = `status NOT IN ('visszavonva', 'sikertelen')`;

const hm = (d: string | Date) => new Date(d).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });
export function leadText(r: Pick<Row, 'choice' | 'status' | 'project_id' | 'execute_at' | 'draft_id' | 'result'>): string {
  if (r.choice === 'tovabb') return r.project_id ? 'Továbbvisszük – a Projektek között van' : 'Érdekel – a Játékok között van';
  if (r.status === 'level_keszul') return 'Elutasítjuk – a levél még készül, addig semmi nem megy ki';
  if (r.status === 'varakozik') return r.draft_id ? `Elutasítjuk – a levél ${r.execute_at ? hm(r.execute_at) : ''} után megy ki` : 'Elutasítjuk – levél nem megy, mert most nem várnak tőlünk választ';
  if (r.status === 'kuldes') return 'Elutasítjuk – a levél épp megy ki';
  return r.result || 'Elutasítva';
}
const toState = (r: Row): LeadState => ({ choice: r.choice, status: r.status, text: leadText(r), undo: ['kesz', 'level_keszul', 'varakozik'].includes(r.status), again: r.choice === 'elutasit' && r.status === 'elkuldve' });

/** Az élő választások a megadott levelezésekhez (a lista jelöléséhez). */
export async function leadChoicesFor(threadIds: string[]): Promise<Map<string, LeadState>> {
  if (!threadIds.length) return new Map();
  return new Map((await q<Row>(`SELECT * FROM lead_choices WHERE thread_id = ANY($1::uuid[]) AND ${LIVE_SQL}`, [threadIds])).map((r) => [r.thread_id, toState(r)]));
}

export async function chooseLead(threadId: string, choice: LeadChoice, u: Who, o: { /** az Asztalra is kerüljön (teszt vagy „Kell” után) */ desk?: boolean } = {}): Promise<LeadState> {
  if (u.role !== 'admin') throw new ConflictError('ADMIN_ONLY', 'Erről egyelőre csak admin dönthet.');
  const t = await q1<{ id: string; project_id: string | null; open: boolean; last_message_id: string | null; hidden: boolean; internal: boolean; from_addr: string | null; from_name: string | null; topic: string | null; subject: string }>(
    `SELECT t.id, t.project_id, (t.category = 'normal' AND t.state = 'valaszra_var') AS open, t.last_message_id, t.hidden_at IS NOT NULL AS hidden, t.internal, m.from_addr, m.from_name, t.topic, t.subject
       FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [threadId]);
  if (!t || t.hidden || t.internal) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levelezés.');
  const s = await latestScore(threadId);
  if (!s && choice === 'elutasit') throw new ConflictError('NO_SCORE', 'Ehhez a levelezéshez még nincs Publisher Score.');
  // 2026-12-28: a már kiment elutasítás után is meg lehet gondolni magunkat (továbbvisszük) – a régi döntés a naplóban marad
  if (choice === 'tovabb') await q(`UPDATE lead_choices SET status = 'visszavonva', result = result || ' (felülbírálva: továbbvisszük)', updated_at = now() WHERE thread_id = $1 AND choice = 'elutasit' AND status = 'elkuldve'`, [threadId]);
  const live = await q1<Row>(`SELECT * FROM lead_choices WHERE thread_id = $1 AND ${LIVE_SQL}`, [threadId]);
  const upgrade = live?.choice === 'tovabb' && choice === 'tovabb' && !!o.desk && !t.project_id;   // már jobbra húztuk, most kerül az Asztalra
  if (live && !upgrade) throw new ConflictError('ALREADY', 'Erről a játékról már döntöttél – előbb vond vissza.');
  const ins = async (f: Partial<Row>) => {
    try {
      const r = (await q1<Row>(`INSERT INTO lead_choices (thread_id, user_id, choice, status, project_id, project_created, coach_request_id, draft_id, draft_version, last_message_id, prev_category, execute_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $4 = 'varakozik' THEN now() + make_interval(mins => $12) END) RETURNING *`,
      [threadId, u.id, choice, f.status, f.project_id ?? null, !!f.project_created, f.coach_request_id ?? null, f.draft_id ?? null, f.draft_version ?? null, t.last_message_id, f.prev_category ?? null, REJECT_DELAY_MIN]))!;
      await audit({ userId: u.id, action: 'lead_choice', entityType: 'thread', entityId: threadId, details: { choice, status: r.status, id: r.id } });
      return r;
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictError('ALREADY', 'Erről a játékról már döntöttél – frissítsd az oldalt.');
      throw e;
    }
  };

  if (choice === 'tovabb') {
    // „Mégis érdekel” egy elutasított játéknál (2026-12-29): a játék állapota se maradjon elutasított, különben az Elutasított listában ragadna
    await q(`UPDATE games SET stage = 'ertekeles_alatt', stage_by = 'kezi', stage_reason = 'Mégis érdekel.', stage_quote = '', stage_at = now(), updated_at = now() WHERE id = (SELECT game_id FROM mail_threads WHERE id = $1) AND stage = 'elutasitott'`, [threadId]);
    // előbb a jelölés (dupla húzásnál csak az egyik jut tovább), utána a projekt
    const row = upgrade ? live! : await ins({ status: 'kesz', project_id: t.project_id, project_created: false });
    if (t.project_id || !o.desk) return toState(row);
    try {
      const name = ((s as { gameName?: string } | null)?.gameName || t.topic || t.subject).trim().slice(0, 200);
      const domain = (t.from_addr ?? '').split('@')[1]?.toLowerCase() ?? '';
      const id = await createProject('asztalon', { name, partner: (t.from_name ?? '').slice(0, 200), keywords: [name], partner_domains: domain && !isFreeMailDomain(domain) ? [domain] : [], ball: t.open ? 'nalunk' : 'naluk' }, u.id, { fromThreadId: threadId });
      return toState((await q1<Row>(`UPDATE lead_choices SET project_id = $2, project_created = true, updated_at = now() WHERE id = $1 RETURNING *`, [row.id, id]))!);
    } catch (e) {
      if (!upgrade) await q(`DELETE FROM lead_choices WHERE id = $1`, [row.id]);
      throw e;
    }
  }

  const last = await q1<{ decision: string }>(`SELECT decision FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [threadId]);
  if (last?.decision === 'kell') throw new ConflictError('KELL', 'Erre a játékra már „Kell” döntés született – a levél oldalán módosíthatod.');
  if (await emailStopped()) throw new ConflictError('STOPPED', 'A levélküldés le van állítva (vészleállítás) – előbb oldd fel.');
  if (!t.open) return toState(await ins({ status: 'varakozik' }));   // már megválaszolt levelezés: csak a döntés rögzül, levél nem megy
  // kész, a Claude által elutasításnak írt, a legutóbbi levélre szóló, kézzel nem átírt tervezet? – ez mehet; az önálló küldés addig nem nyúlhat hozzá (visszavonható maradjon)
  const d = await q1<{ id: string; version: number; body: string }>(`SELECT d.id, d.version, d.body FROM drafts d JOIN mail_threads x ON x.id = d.thread_id
    WHERE d.thread_id = $1 AND d.status = 'aktiv' AND d.auto_category = 'elutasitas' AND NOT d.edited AND d.reply_to_message_id = x.last_inbound_id`, [threadId]);
  if (d && !unsafe(d.body)) {
    const row = await ins({ status: 'varakozik', draft_id: d.id, draft_version: d.version, prev_category: 'elutasitas' });
    await q(`UPDATE drafts SET auto_category = NULL WHERE id = $1`, [d.id]);
    return toState(row);
  }
  const coach = await requestCoach(threadId, REJECT_TEXT, u as Parameters<typeof requestCoach>[2]);
  try { return toState(await ins({ status: 'level_keszul', coach_request_id: coach })); }
  catch (e) { await cancelCoach(coach, u as Parameters<typeof cancelCoach>[1]).catch(() => {}); throw e; }
}

/** Elutasításban pénzügyi ajánlat vagy jogi szó nem mehet ki emberi átnézés nélkül. */
const unsafe = (body: string) => moneyOffer(body) || legalTerms(body);

export async function undoLead(threadId: string, u: Who): Promise<void> {
  if (u.role !== 'admin') throw new ConflictError('ADMIN_ONLY', 'Erről egyelőre csak admin dönthet.');
  const r = await q1<Row>(`UPDATE lead_choices SET status = 'visszavonva', result = 'Visszavonva.', updated_at = now()
    WHERE thread_id = $1 AND status IN ('kesz', 'level_keszul', 'varakozik') RETURNING *`, [threadId]);
  if (!r) throw new ConflictError('TOO_LATE', 'Már nem vonható vissza (a levél kiment, vagy nincs mit visszavonni).');
  if (r.coach_request_id) await q(`UPDATE coach_requests SET status = 'visszavonva', answered_at = now() WHERE id = $1 AND status = 'var'`, [r.coach_request_id]);
  // 2026-12-28: a visszavont elutasítás levele NEM kapja vissza az önálló-küldés témáját – különben percek múlva magától kiment volna, amit épp visszavontál
  if (r.choice === 'tovabb' && r.project_created && r.project_id) {
    // csak amit a húzás hozott létre: a projekt a kukába (visszaállítható), a levelezés leválik róla
    await trashProject(r.project_id, u.id).catch((e) => { if (!(e instanceof ConflictError)) throw e; });
    await q(`UPDATE mail_threads SET project_id = NULL WHERE id = $1 AND project_id = $2`, [threadId, r.project_id]);
  }
  await audit({ userId: u.id, action: 'lead_choice_undone', entityType: 'thread', entityId: threadId, details: { id: r.id, choice: r.choice } });
}

/** Worker: az elkészült elutasító levél 1 órás várakozása, majd a kiküldés. */
export async function leadChoiceTick(limit = 5): Promise<{ ready: number; sent: number; failed: number }> {
  const out = { ready: 0, sent: 0, failed: 0 };
  const tell = async (r: Row, title: string, body: string) => {
    const t = await q1<{ subject: string }>(`SELECT subject FROM mail_threads WHERE id = $1`, [r.thread_id]);
    await q(`INSERT INTO notifications (user_id, title, body, url) VALUES ($1, $2, $3, $4)`, [r.user_id, title, `${t?.subject ?? ''} – ${body}`.slice(0, 500), `/levelek/${r.thread_id}`]).catch(() => {});
  };
  const fail = async (r: Row, why: string) => {
    await q(`UPDATE lead_choices SET status = 'sikertelen', result = $2, updated_at = now() WHERE id = $1`, [r.id, why]);
    await tell(r, 'Az elutasítás nem ment ki', why);
    out.failed++;
  };
  // 0) a húzás után „Kell” döntés született → az elutasítás tárgytalan, levél nem megy ki (2026-12-28)
  for (const r of await q<Row>(`UPDATE lead_choices l SET status = 'visszavonva', result = 'Visszavonva: közben „Kell” döntés született.', updated_at = now()
      WHERE l.choice = 'elutasit' AND l.status IN ('level_keszul', 'varakozik')
        AND (SELECT pd.decision = 'kell' AND pd.created_at > l.created_at FROM publisher_decisions pd WHERE pd.thread_id = l.thread_id ORDER BY pd.created_at DESC LIMIT 1) RETURNING *`)) {
    if (r.coach_request_id) await q(`UPDATE coach_requests SET status = 'visszavonva', answered_at = now() WHERE id = $1 AND status = 'var'`, [r.coach_request_id]);
    await tell(r, 'Az elutasítás nem megy ki', 'Közben „Kell” döntés született erre a játékra.');
  }
  // 1) elkészült-e a levél
  for (const r of await q<Row & { coach: string | null; d_id: string | null; d_version: number | null; d_body: string | null; last_msg: string | null; fresh: boolean | null }>(
    `SELECT l.*, c.status AS coach, d.id AS d_id, d.version AS d_version, d.body AS d_body, t.last_message_id AS last_msg, d.reply_to_message_id = t.last_inbound_id AS fresh
       FROM lead_choices l JOIN mail_threads t ON t.id = l.thread_id LEFT JOIN coach_requests c ON c.id = l.coach_request_id
       LEFT JOIN draft_versions v ON v.coach_request_id = l.coach_request_id LEFT JOIN drafts d ON d.id = v.draft_id AND d.version = v.version AND d.status = 'aktiv'
      WHERE l.status = 'level_keszul' AND c.status IS DISTINCT FROM 'var' ORDER BY l.created_at LIMIT $1`, [limit])) {
    if (r.coach !== 'kesz' || !r.d_id || !r.d_body || !r.fresh) { await fail(r, 'Nem készült el kiküldhető levél – nézd meg a levél oldalán.'); continue; }
    if (unsafe(r.d_body)) { await fail(r, 'A levélben pénzügyi vagy jogi szó van – nézd át, és küldd el te.'); continue; }
    const ok = await q(`UPDATE lead_choices SET status = 'varakozik', draft_id = $2, draft_version = $3, last_message_id = $4, execute_at = now() + make_interval(mins => $5), updated_at = now()
      WHERE id = $1 AND status = 'level_keszul' RETURNING id`, [r.id, r.d_id, r.d_version, r.last_msg, REJECT_DELAY_MIN]);
    if (ok.length) { out.ready++; await tell(r, `Elutasító levél kész – ${REJECT_DELAY_MIN / 60} óra múlva kimegy`, 'Addig visszavonhatod: Játékok → Válogatás → Eldobottak.'); }
  }
  // 2) letelt a várakozás (vészleállításnál a sor vár)
  if (await emailStopped()) return out;
  // újraindulás közben megszakadt küldés: 15 perc után újra sorra kerül (a kérésazonosító miatt kétszer nem mehet ki)
  await q(`UPDATE lead_choices SET status = 'varakozik', updated_at = now() WHERE status = 'kuldes' AND updated_at < now() - interval '15 minutes'`);
  for (const r of await q<Row>(`UPDATE lead_choices SET status = 'kuldes', updated_at = now() WHERE id IN (
      SELECT id FROM lead_choices WHERE status = 'varakozik' AND execute_at <= now() ORDER BY execute_at LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING *`, [limit])) {
    const u = await q1<{ role: string; active: boolean }>(`SELECT role, active FROM users WHERE id = $1`, [r.user_id]);
    if (!u?.active || u.role !== 'admin') { await fail(r, 'A döntéshozó már nem aktív admin.'); continue; }
    // a küldés utolsó pillanatában is: közben „Kell” döntés → nem megy ki
    const now = await q1<{ kell: boolean }>(`SELECT decision = 'kell' AND created_at > (SELECT created_at FROM lead_choices WHERE id = $2) AS kell FROM publisher_decisions WHERE thread_id = $1 ORDER BY created_at DESC LIMIT 1`, [r.thread_id, r.id]);
    if (now?.kell) { await q(`UPDATE lead_choices SET status = 'visszavonva', result = 'Visszavonva: közben „Kell” döntés született.', updated_at = now() WHERE id = $1`, [r.id]); await tell(r, 'Az elutasítás nem megy ki', 'Közben „Kell” döntés született erre a játékra.'); continue; }
    let msg = 'Elutasítva – levél nem ment, mert nem vártak tőlünk választ.';
    const already = r.draft_id ? (await q1<{ status: string }>(`SELECT status FROM drafts WHERE id = $1`, [r.draft_id]))?.status === 'elkuldve' : false;
    if (already) msg = 'Elutasítva – a levél kiment';   // közben kézzel elküldték
    else if (r.draft_id) {
      // jött-e a postafiókba új levél, amit az app még nem látott → előbb a szinkron hozza be, utána újra sorra kerül
      if (await unseenInMailbox(r.thread_id)) { await q(`UPDATE lead_choices SET status = 'varakozik', execute_at = now() + interval '1 minute', updated_at = now() WHERE id = $1`, [r.id]); continue; }
      const s = await approveAndSend({ userId: r.user_id, draftId: r.draft_id, version: Number(r.draft_version), expectedLastMessageId: String(r.last_message_id), idempotencyKey: 'lead_' + r.id.replace(/-/g, ''), mode: 'egyedi' })
        .catch((e: Error) => ({ ok: false, status: 'sikertelen', message: e.message }));
      // „ellenőrzés alatt”: a szolgáltató nem válaszolt időben – a küldési sor visszaellenőrzi, itt nem próbáljuk újra
      if (!s.ok && s.status !== 'ellenorzes_alatt' && s.status !== 'mar_jovahagyva') { await fail(r, `Nem ment ki: ${s.message}`); continue; }
      msg = s.ok ? 'Elutasítva – a levél kiment' : 'Elutasítva – a levél küldése ellenőrzés alatt';
    }
    await decide(r.thread_id, 'nem_kell', 'Balra húzva: elutasítjuk.', r.user_id).catch((e) => console.error('lead_choice döntés', e));
    await q(`UPDATE lead_choices SET status = 'elkuldve', result = $2, updated_at = now() WHERE id = $1`, [r.id, msg]);
    out.sent++;
  }
  return out;
}
