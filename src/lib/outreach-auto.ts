import { audit } from './audit';
import { q, q1 } from './db';
import { addressProblem } from './dev-outreach';
import { ConflictError } from './errors';
import { incompleteParts } from './placeholders';
import { isOptoutSuggested } from './optout';
import { type Goal, OUTREACH_AUTO_HOURS, OUTREACH_AUTO_MAX } from './outreach-goals';
import { PRICE, queueOutreach, RECENT_DAYS } from './outreach';
import { notifyAdmins } from './rule-conflicts';
import { emailStopped } from './stops';

/**
 * Creator-megkeresés 12 óra után magától (Dani 2026-12-30: „2. Ok” – TUDATOS ELTÉRÉS a „creatorokat az app nem keres meg magától” szabálytól).
 * Csak annak a creatornak megy, akit ember már leokézott, és csak a Claude által írt, ellenőrzött, érintetlen levél. Fizetett és embargós anyagot mindig ember küld.
 * A küldés ugyanaz, mint az „Elküldöm” után: közös napi 25, 2–4 perc szünet, Márk CC, leiratkozás- és címellenőrzés; a „Levélküldés” vészleállítás megállítja.
 */
const HUMAN_GOALS: Goal[] = ['fizetett', 'embargo'];
export type OutreachAuto = { enabled: boolean; dailyMax: number };
export async function outreachAuto(): Promise<OutreachAuto> {
  const v = (await q1<{ value: { enabled?: boolean; dailyMax?: number } }>(`SELECT value FROM app_settings WHERE key = 'outreach.auto'`))?.value, m = Number(v?.dailyMax);
  return { enabled: v?.enabled === true, dailyMax: Number.isInteger(m) && m >= 1 && m <= 25 ? m : OUTREACH_AUTO_MAX };
}
/** Csak admin (a route ellenőrzi). Kikapcsoláskor a várakozó piszkozat csak „Elküldöm” gombbal mehet. */
export async function setOutreachAuto(p: Partial<OutreachAuto>, userId: string): Promise<OutreachAuto> {
  const next = { ...(await outreachAuto()), ...p };
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('outreach.auto', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(next), userId]);
  if (!next.enabled) await q(`UPDATE outreach_drafts SET auto_send_at = NULL WHERE auto_send_at IS NOT NULL`);
  await audit({ userId, action: 'outreach_auto_set', entityType: 'app_settings', details: next });
  return next;
}
/** A Claude most mentett levele kap-e határidőt (a betöltés hívja). */
export async function scheduleOutreachAuto(draftId: string): Promise<boolean> {
  if (!(await outreachAuto()).enabled) return false;
  const r = await q(`UPDATE outreach_drafts SET auto_send_at = now() + make_interval(hours => $2) WHERE id = $1 AND status = 'piszkozat' AND channel = 'email' AND to_email IS NOT NULL
    AND goal <> ALL($3) RETURNING id`, [draftId, OUTREACH_AUTO_HOURS, HUMAN_GOALS]);
  return r.length > 0;
}
/** „Ne küldd magától”: a piszkozat marad, csak az „Elküldöm” gombbal megy ki. */
export async function stopOutreachAuto(id: string, userId: string) {
  const r = await q(`UPDATE outreach_drafts SET auto_send_at = NULL, updated_at = now() WHERE id = $1 AND status = 'piszkozat' AND auto_send_at IS NOT NULL RETURNING id`, [id]);
  if (!r.length) throw new ConflictError('STATE', 'Ez a megkeresés már nem megy ki magától.');
  await audit({ userId, action: 'outreach_auto_stopped', entityType: 'outreach', entityId: id });
}
/** A lejárt, érintetlen piszkozatok sorba állítása; minden feltétel frissen ellenőrizve. */
export async function outreachAutoTick(now = new Date()): Promise<{ queued: number; skipped: number; capped: number }> {
  const s = await outreachAuto(), out = { queued: 0, skipped: 0, capped: 0 };
  if (!s.enabled || await emailStopped()) return out;
  const due = await q<{ id: string; version: number; to_email: string | null; subject: string; body: string; creator_id: string; name: string }>(
    `SELECT d.id, d.version, d.to_email, d.subject, d.body, d.creator_id, c.name FROM outreach_drafts d JOIN creators c ON c.id = d.creator_id
     WHERE d.status = 'piszkozat' AND d.auto_send_at <= $1 ORDER BY d.auto_send_at LIMIT 10`, [now.toISOString()]);
  for (const d of due) {
    const used = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM outreach_drafts WHERE (auto_queued_at AT TIME ZONE 'Europe/Budapest')::date = ($1::timestamptz AT TIME ZONE 'Europe/Budapest')::date`, [now.toISOString()]))!.n;
    if (used >= s.dailyMax) { out.capped++; continue; }   // holnap megy (a határidő marad)
    const recent = await q1(`SELECT 1 FROM outreach_drafts WHERE id <> $1 AND (creator_id = $2 OR lower(to_email) = lower($3)) AND sent_at > now() - make_interval(days => $4)`, [d.id, d.creator_id, d.to_email, RECENT_DAYS]);
    let why = PRICE.test(`${d.subject}\n${d.body}`) ? 'ár vagy díj van a szövegben' : incompleteParts(`${d.subject}\n${d.body}`).length ? 'kitöltetlen rész van a szövegben'
      : recent ? `${RECENT_DAYS} napon belül már írtunk neki` : (await isOptoutSuggested(d.to_email)) ? 'a címről leiratkozási kérés jött, amiről még nem döntöttél' : await addressProblem(d.to_email);
    // csak az állíthatja sorba, aki a határidőt is elviszi (közben megállított / átírt levél nem mehet)
    const mine = await q(`UPDATE outreach_drafts SET auto_send_at = NULL, auto_queued_at = CASE WHEN $3 THEN $4::timestamptz END WHERE id = $1 AND version = $2 AND status = 'piszkozat' AND auto_send_at IS NOT NULL RETURNING id`,
      [d.id, d.version, !why, now.toISOString()]);
    if (!mine.length) continue;
    if (!why) {
      const r = await queueOutreach([{ id: d.id, version: d.version }], null);
      if (r.queued.length) { out.queued++; await audit({ userId: null, action: 'outreach_auto_queued', entityType: 'outreach', entityId: d.id, details: { version: d.version, hours: OUTREACH_AUTO_HOURS } }); continue; }
      why = r.skipped[0]?.reason ?? 'közben változott';
    }
    await q(`UPDATE outreach_drafts SET auto_queued_at = NULL, last_error = $2 WHERE id = $1`, [d.id, `Nem ment ki magától: ${why} Nézd át, és küldd el kézzel, ha jó.`.slice(0, 400)]);
    out.skipped++;
  }
  if (out.skipped) await notifyAdmins('Creator-megkeresés nem ment ki magától', `${out.skipped} levél a 12 óra után sem ment ki, mert közben valami változott – nézd át.`, '/kreatorok/megkeresesek?s=teendo').catch(() => {});
  return out;
}
