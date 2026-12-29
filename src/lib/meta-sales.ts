import { createHash, randomBytes } from 'node:crypto';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { MetaFileError, parseMetaFile } from './own-data/meta-daily';
import { commonLastDay, dayAdd } from './own-finance-util';

/**
 * Meta (Quest) saját eladások napi bontásban – BIZALMAS, csak admin (Dani 2026-12-29: „csinaljuk meg ugy h 1 kattintas legyen”).
 * Út: „Eladások frissítése” gomb → kérés → Dani gépén a böngésző-bővítmény, az ott már belépett böngészőben letölti a Meta saját havi jelentését → ide küldi.
 *  - az app a Metához nem lép be, jelszót, sütit nem kér és nem kap; a bővítmény kulcsa CSAK erre a feltöltésre jó, visszavonható, itt csak a hash-e van meg;
 *  - alapból KI: admin kapcsolja be, megírva, mire szól a Meta engedélye (a Facebook feltételeinek 3.2.3 pontja engedélyhez köti az automatikus letöltést);
 *  - ha a gép ki van kapcsolva vagy lejárt a belépés, azt kiírjuk – friss dátum csak ténylegesen betöltött napból lesz;
 *  - egy nap = egy fájl: újratöltéskor a nap cserélődik, így semmi nem duplázódik.
 */
export const EXT_VERSION = '1.0.0';
const KEY = 'meta_fin';
const RUN_MIN = 8, WAIT_H = 24;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

export type MetaSettings = { auto: boolean; daily: boolean; note: string; by: string | null; at: string | null };
export async function metaSettings(): Promise<MetaSettings> {
  const r = await q1<{ value: Partial<MetaSettings> }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]);
  return { auto: false, daily: false, note: '', by: null, at: null, ...(r?.value ?? {}) };
}
export async function setMetaAuto(on: boolean, note: string, by: string) {
  const n = note.trim().slice(0, 500);
  if (on && n.length < 10) throw new MetaFileError('Írd le röviden, kitől és mire kaptatok engedélyt a Metától (legalább 10 betű).');
  const v = { auto: on, ...(on ? { note: n } : {}), by, at: new Date().toISOString() };
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value, updated_at = now()`, [KEY, JSON.stringify(v)]);
  if (!on) await q(`UPDATE meta_fin_runs SET status = 'hiba', finished_at = now(), code = 'kikapcsolva', message = $1 WHERE status IN ('kert', 'fut')`, [CODE.kikapcsolva]);
  await audit({ userId: by, action: on ? 'meta_fin_auto_on' : 'meta_fin_auto_off', entityType: 'settings', entityId: KEY, details: on ? { note: n } : {} });
}

/** Naponta egyszer magától is – alapból KI (Dani 2026-12-29: „1 kattintas legyen”), külön kapcsoló. */
export async function setMetaDaily(on: boolean, by: string) {
  if (on && !(await metaSettings()).auto) throw new MetaFileError('Előbb kapcsold be a Meta-letöltést.');
  await q(`UPDATE app_settings SET value = value || jsonb_build_object('daily', $2::boolean), updated_at = now() WHERE key = $1`, [KEY, on]);
  await audit({ userId: by, action: on ? 'meta_fin_daily_on' : 'meta_fin_daily_off', entityType: 'settings', entityId: KEY });
}

// ---------------------------------------------------------------------------------------------
// Betöltés: teljes napok cseréje egy tranzakcióban
// ---------------------------------------------------------------------------------------------
export type Loaded = { days: number; changed: number; rows: number; first: string; last: string };
export async function ingestMeta(buf: Buffer, opts: { by: string; runId?: string; source: 'kezi' | 'bovitmeny' }): Promise<Loaded> {
  const days = parseMetaFile(buf);
  let changed = 0, rows = 0;
  const out = await tx(async (c) => {
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('meta_fin'))`);
    for (const d of days) {
      const old = (await c.query<{ checksum: string }>(`SELECT checksum FROM meta_fin_days WHERE company_id = $1 AND day = $2`, [d.companyId, d.day])).rows[0];
      rows += d.rows.length;
      if (old?.checksum === d.checksum) { await c.query(`UPDATE meta_fin_days SET loaded_at = now() WHERE company_id = $1 AND day = $2`, [d.companyId, d.day]); continue; }
      changed++;
      await c.query(`DELETE FROM meta_fin_days WHERE company_id = $1 AND day = $2`, [d.companyId, d.day]);
      await c.query(`INSERT INTO meta_fin_days (company_id, day, timezone, rows, checksum) VALUES ($1, $2, $3, $4, $5)`, [d.companyId, d.day, d.timezone, d.rows.length, d.checksum]);
      if (d.rows.length) await c.query(`INSERT INTO meta_fin_rows (company_id, day, app_id, action_type, country, tx_count, units, net_usd, dev_usd)
          SELECT $1, $2, x.a, x.t, x.c, x.n, x.u, x.net, x.dev FROM unnest($3::text[], $4::text[], $5::text[], $6::int[], $7::int[], $8::numeric[], $9::numeric[]) AS x(a, t, c, n, u, net, dev)`,
        [d.companyId, d.day, d.rows.map((r) => r.appId), d.rows.map((r) => r.action), d.rows.map((r) => r.country), d.rows.map((r) => r.count), d.rows.map((r) => r.units), d.rows.map((r) => r.net.toFixed(8)), d.rows.map((r) => r.dev.toFixed(8))]);
    }
    const r: Loaded = { days: days.length, changed, rows, first: days[0].day, last: days.at(-1)!.day };
    if (opts.runId) await c.query(`UPDATE meta_fin_runs SET days = days + $2, rows = rows + $3 WHERE id = $1`, [opts.runId, r.days, r.rows]);
    else {
      await c.query(`INSERT INTO meta_fin_runs (source, status, requested_by, started_at, finished_at, days, rows, message) VALUES ($1, 'kesz', $2, now(), now(), $3, $4, $5)`, [opts.source, opts.by, r.days, r.rows, `Betöltve: ${r.first} – ${r.last}.`]);
      // a várakozó kérést a kézi feltöltés teljesítette: ne töltsük le még egyszer
      await c.query(`UPDATE meta_fin_runs SET status = 'kesz', finished_at = now(), message = 'Közben kézzel feltöltött fájlból megjött.' WHERE status = 'kert'`);
    }
    await audit({ userId: opts.by, action: 'meta_fin_loaded', entityType: 'settings', entityId: KEY, details: { days: r.days, changed, first: r.first, last: r.last, source: opts.source } }, c);
    return r;
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Kérés → a bővítmény elviszi → lezárja
// ---------------------------------------------------------------------------------------------
/** Miért nem sikerült – a bővítmény csak kódot küld, a szöveg itt van. */
const CODE: Record<string, string> = {
  kikapcsolva: 'A Meta-letöltés ki van kapcsolva.',
  lejart: 'A géped 24 órán belül nem jelentkezett (kikapcsolva, vagy a böngésző nem futott). Nyisd meg a böngészőt, és nyomd meg újra.',
  idotullepes: 'A letöltés elindult, de nem fejeződött be. Nyomd meg újra; ha ismétlődik, töltsd fel a fájlt kézzel.',
  belepes: 'A Meta újra belépést kér. Lépj be a Meta fejlesztői oldalán ebben a böngészőben, utána nyomd meg újra.',
  nincs_tanitva: 'A bővítmény még nem tudja, hol van a letöltés gomb. Nyisd meg a Meta pénzügyi oldalát, és töltsd le egyszer kézzel a havi jelentést – utána már magától megy.',
  nem_talalom: 'A Meta oldalán nem találtam a letöltés gombot (megváltozhatott az oldal). Töltsd le ott egyszer kézzel a havi jelentést, abból újra megtanulja.',
  nem_jott_fajl: 'A Meta oldala nem adta a fájlt. Próbáld újra kicsit később, vagy töltsd fel kézzel.',
  nem_olvashato: 'A fájl letöltődött a Letöltések mappába, de a bővítmény nem tudta átvenni. Válaszd ki itt kézzel.',
  hibas_fajl: 'A letöltött fájl nem a havi jelentés, ezért nem töltöttem be.',
  ures: 'A letöltés lefutott, de fájl nem érkezett.',
};
export const metaCodes = Object.keys(CODE);

async function expireRuns() {
  await q(`UPDATE meta_fin_runs SET status = 'kesz', finished_at = now(), message = 'Megjött a fájl.' WHERE status = 'fut' AND days > 0 AND started_at < now() - make_interval(mins => $1)`, [RUN_MIN]);
  await q(`UPDATE meta_fin_runs SET status = 'hiba', finished_at = now(), code = CASE status WHEN 'kert' THEN 'lejart' ELSE 'idotullepes' END, message = CASE status WHEN 'kert' THEN $1 ELSE $2 END
    WHERE (status = 'kert' AND requested_at < now() - make_interval(hours => $3)) OR (status = 'fut' AND started_at < now() - make_interval(mins => $4))`, [CODE.lejart, CODE.idotullepes, WAIT_H, RUN_MIN]);
}
/** A gomb: egyszerre egy nyitott kérés lehet. false: nem indult (kikapcsolva / nincs összekapcsolt gép). */
export async function requestMeta(by: string): Promise<{ started: boolean; reason?: 'ki' | 'nincs_gep' }> {
  await expireRuns();
  if (!(await metaSettings()).auto) return { started: false, reason: 'ki' };
  if (!(await q1(`SELECT 1 FROM meta_fin_keys k JOIN users u ON u.id = k.user_id WHERE k.revoked_at IS NULL AND u.active AND u.role = 'admin'`))) return { started: false, reason: 'nincs_gep' };
  await q(`INSERT INTO meta_fin_runs (source, status, requested_by) VALUES ('gomb', 'kert', $1) ON CONFLICT DO NOTHING`, [by]);
  await audit({ userId: by, action: 'meta_fin_requested', entityType: 'settings', entityId: KEY });
  return { started: true };
}

export type Uploader = { id: string; user_id: string };
export async function createUploaderKey(by: string, label: string) {
  const key = 'mu_' + randomBytes(32).toString('base64url');
  const r = (await q1<{ id: string }>(`INSERT INTO meta_fin_keys (key_hash, user_id, label) VALUES ($1, $2, $3) RETURNING id`, [sha(key), by, label.trim().slice(0, 60) || 'Böngésző']))!;
  await audit({ userId: by, action: 'meta_fin_key_created', entityType: 'settings', entityId: r.id });
  return { id: r.id, key };
}
export async function revokeUploaderKey(id: string, by: string) {
  await q(`UPDATE meta_fin_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [id]);
  await audit({ userId: by, action: 'meta_fin_key_revoked', entityType: 'settings', entityId: id });
}
export async function authUploader(req: Request): Promise<Uploader | Response> {
  const m = /^Bearer\s+(mu_[A-Za-z0-9_-]{43})$/.exec(req.headers.get('authorization') ?? '');
  const k = m && await q1<Uploader>(`UPDATE meta_fin_keys k SET last_seen_at = now() FROM users u
    WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.id = k.user_id AND u.active AND u.role = 'admin' RETURNING k.id, k.user_id`, [sha(m[1])]);
  return k || Response.json({ error: 'Érvénytelen vagy visszavont bővítmény-kulcs.' }, { status: 401 });
}
export async function noteUploader(id: string, p: { version?: string; taught?: boolean }) {
  await q(`UPDATE meta_fin_keys SET version = coalesce($2, version), taught = coalesce($3, taught) WHERE id = $1`, [id, p.version?.slice(0, 20) ?? null, p.taught ?? null]);
}

export type Job = { id: string; user: boolean; prev: boolean };
/** A bővítmény kérdezi: van-e dolga. Gombnyomásra bármikor; ha a napi kapcsoló be van kapcsolva, magától naponta legfeljebb egyszer (10 óra után, ha a tegnapi nap még hiányzik). */
export async function nextJob(u: Uploader, now = new Date()): Promise<Job | null> {
  await expireRuns();
  const set = await metaSettings();
  if (!set.auto) return null;
  const prevEnd = dayAdd(`${utcDay(now).slice(0, 7)}-01`, -1);
  const prev = !(await q1(`SELECT 1 FROM meta_fin_days WHERE day = $1`, [prevEnd]));
  const r = await q1<{ id: string }>(`UPDATE meta_fin_runs SET status = 'fut', started_at = now() WHERE status = 'kert' RETURNING id`);
  if (r) return { id: r.id, user: true, prev };
  if (!set.daily) return null;
  const due = await q1<{ due: boolean }>(`SELECT extract(hour FROM $1::timestamptz AT TIME ZONE 'Europe/Budapest') >= 10
      AND NOT EXISTS (SELECT 1 FROM meta_fin_days WHERE day >= $2::date)
      AND NOT EXISTS (SELECT 1 FROM meta_fin_runs WHERE source = 'napi' AND (requested_at AT TIME ZONE 'Europe/Budapest')::date = ($1::timestamptz AT TIME ZONE 'Europe/Budapest')::date)
      AND NOT EXISTS (SELECT 1 FROM meta_fin_runs WHERE status = 'fut') AS due`, [now.toISOString(), dayAdd(utcDay(now), -1)]);
  if (!due?.due) return null;
  const n = await q1<{ id: string }>(`INSERT INTO meta_fin_runs (source, status, requested_by, requested_at, started_at) VALUES ('napi', 'fut', $1, $2, now()) ON CONFLICT DO NOTHING RETURNING id`, [u.user_id, now.toISOString()]);
  return n ? { id: n.id, user: false, prev } : null;
}
export const openJob = (id: string) => q1<{ id: string }>(`SELECT id FROM meta_fin_runs WHERE id = $1 AND status = 'fut'`, [id]);
export async function finishJob(id: string, code: string | null): Promise<boolean> {
  const run = await q1<{ days: number }>(`SELECT days FROM meta_fin_runs WHERE id = $1 AND status = 'fut'`, [id]);
  if (!run) return false;
  // „kész” csak akkor, ha tényleg megjött egy fájl
  const c = run.days > 0 ? null : code && CODE[code] ? code : 'ures';
  const last = c ? null : (await metaCoverage())?.last ?? null;
  await q(`UPDATE meta_fin_runs SET status = $2, finished_at = now(), code = $3, message = $4 WHERE id = $1 AND status = 'fut'`, [id, c ? 'hiba' : 'kesz', c, c ? CODE[c] : `Megjött, adat ${last}-ig.`]);
  return true;
}

// ---------------------------------------------------------------------------------------------
// Meddig van adat, és mi hiányzik
// ---------------------------------------------------------------------------------------------
/** Az utolsó nap, ameddig minden (nem régóta elmaradt) cég jelentése megvan, és a betöltött napok. null: még nincs adat. */
export async function metaCoverage(): Promise<{ last: string; days: Set<string> } | null> {
  const cs = await q<{ company_id: string; last: string }>(`SELECT company_id, max(day)::text AS last FROM meta_fin_days GROUP BY 1`);
  const { last, used } = commonLastDay(cs);
  if (!last) return null;
  const ids = used.map((c) => c.company_id);
  const ds = await q<{ day: string }>(`SELECT day::text FROM meta_fin_days WHERE company_id = ANY($1::text[]) AND day <= $2 GROUP BY day HAVING count(*) = $3`, [ids, last, ids.length]);
  return { last, days: new Set(ds.map((d) => d.day)) };
}
/** A két nap közötti (zárt) napok közül hány hiányzik. */
export function missingDays(have: Set<string>, from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = dayAdd(d, 1)) if (!have.has(d)) out.push(d);
  return out;
}

/** A Meta app_id-jához a játék neve: kézzel megadott → bolti azonosító szerinti játék → a stúdió listája. */
export const META_NAME = `LEFT JOIN meta_fin_apps mn ON mn.app_id = r.app_id
  LEFT JOIN LATERAL (SELECT gg.id, gg.name FROM game_links l JOIN games gg ON gg.id = l.game_id
     WHERE l.kind = 'quest' AND l.external_id = r.app_id AND gg.merged_into IS NULL AND gg.deleted_at IS NULL AND gg.origin <> 'versenytars' LIMIT 1) g ON true
  LEFT JOIN LATERAL (SELECT a->>'name' AS name FROM app_settings s, jsonb_array_elements(s.value->'apps') a WHERE s.key = 'marketing.studio' AND a->>'quest' = r.app_id LIMIT 1) st ON true`;

export async function nameMetaApp(appId: string, name: string, by: string) {
  if (!(await q1(`SELECT 1 FROM meta_fin_rows WHERE app_id = $1`, [appId]))) throw new MetaFileError('Nincs ilyen azonosító a betöltött adatban.');
  await q(`INSERT INTO meta_fin_apps (app_id, name, updated_by) VALUES ($1, $2, $3) ON CONFLICT (app_id) DO UPDATE SET name = EXCLUDED.name, updated_by = EXCLUDED.updated_by, updated_at = now()`, [appId, name.trim().slice(0, 120), by]);
  await audit({ userId: by, action: 'meta_fin_app_named', entityType: 'settings', entityId: appId, details: { name: name.trim().slice(0, 120) } });
}

export type MetaRun = { source: string; status: string; requested_at: string; finished_at: string | null; days: number; code: string | null; message: string | null };
export async function lastMetaRun(): Promise<MetaRun | null> {
  await expireRuns();
  return q1<MetaRun>(`SELECT source, status, requested_at, finished_at, days, code, message FROM meta_fin_runs ORDER BY finished_at DESC NULLS FIRST, requested_at DESC LIMIT 1`);
}
export async function metaView() {
  const run = await lastMetaRun();
  const [settings, cov, keys, apps, range] = await Promise.all([
    metaSettings(), metaCoverage(),
    q<{ id: string; label: string; version: string | null; taught: boolean; created_at: string; last_seen_at: string | null }>(`SELECT id, label, version, taught, created_at, last_seen_at FROM meta_fin_keys WHERE revoked_at IS NULL ORDER BY created_at DESC LIMIT 10`),
    q<{ app_id: string; name: string | null; units: number; first: string; last: string }>(`SELECT r.app_id, coalesce(mn.name, g.name, st.name) AS name, sum(r.units)::int AS units, min(r.day)::text AS first, max(r.day)::text AS last
      FROM meta_fin_rows r ${META_NAME} GROUP BY 1, 2 ORDER BY (coalesce(mn.name, g.name, st.name) IS NULL) DESC, 3 DESC LIMIT 60`),
    q1<{ first: string | null; companies: number; tz: string | null }>(`SELECT min(day)::text AS first, count(DISTINCT company_id)::int AS companies, max(timezone) AS tz FROM meta_fin_days`),
  ]);
  const studio = (await q<{ name: string }>(`SELECT a->>'name' AS name FROM app_settings s, jsonb_array_elements(s.value->'apps') a WHERE s.key = 'marketing.studio' ORDER BY 1`)).map((x) => x.name);
  const missing = cov && range?.first ? missingDays(cov.days, range.first, cov.last) : [];
  return { settings, run, keys, apps, studio, version: EXT_VERSION, first: range?.first ?? null, last: cov?.last ?? null, companies: range?.companies ?? 0, timezone: range?.tz ?? null, missing: missing.length, missingSample: missing.slice(-5) };
}
export type MetaView = Awaited<ReturnType<typeof metaView>>;
