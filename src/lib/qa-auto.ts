import { audit } from './audit';
import { mentionsBuild, windowsOnlyBuild } from './build-detect';
import { detectKeys } from './keys';
import { q, q1 } from './db';
import { ConflictError } from './errors';
import { isAdmin, isQaManager, type Who } from './permissions';
import { AUTO_BRIEF } from './qa-dims';
import { insertAssignment, notifyManagers } from './qa';
import { importedCount, importedNote } from './qa-key-import';
import { enqueue } from './slack/outbox';
import { isStopped } from './stops';

/**
 * 8. QA – 2. rész (Dani 2026-12-20: „Kezdheted”; döntései: „Igen, alapból kikapcsolva”).
 *  - „Tesztelésre javasolt”: ha a fejlesztő levelében build-link (megbízható tárhelyről), kulcs vagy build-melléklet érkezett, és a játékhoz
 *    nincs nyitott tesztfeladat, a játéknál megjelenik a javaslat; egy kattintással kiosztható (Admin / Csapattag).
 *    Csak ígéret (még nincs hozzáférés) → nincs javaslat: előbb a hozzáférést kell bekérni (V1.8 8.1/1 – „ne legyen tesztelhetőként jelölve”).
 *    A nyers kulcs nem kerül a javaslatba (csak annyi, hogy kulcs érkezett); a kulcstárba az app teszi (qa-key-import.ts, 2026-12-22) vagy ember,
 *    a kiadást Admin hagyja jóvá, vagy a 12 órás javaslat viszi (qa-key-auto.ts).
 *    Levélmellékletet az app nem futtat és nem továbbít (V1.8 8.).
 *  - Automatikus kiosztás (V1.8 8.: platformeszköz, VR-tapasztalat, zsáner, elérhetőség, leterheltség): alapból KI, csak admin kapcsolja be.
 *    Csak link vagy kulcs esetén oszt ki magától; felülbírálható (visszavonás + új kiosztás); ha most senkinek nem adható, szól az embereknek.
 *    A tesztelő nem lát levelet: a brief szabványos szöveg, a levélből semmi nem kerül bele.
 */

export const DEVICES = [
  ['quest3', 'Meta Quest 3'], ['quest3s', 'Meta Quest 3S'], ['quest2', 'Meta Quest 2'], ['quest_pro', 'Meta Quest Pro'],
  ['psvr2', 'PS VR2'], ['pcvr', 'PC VR (SteamVR)'], ['pc', 'PC (monitor)'], ['mobil', 'Mobil'],
] as const;
export type Device = (typeof DEVICES)[number][0];
export const DEVICE_LABEL: Record<string, string> = Object.fromEntries(DEVICES);
export const VR_EXP = { kezdo: 'Kezdő', halado: 'Haladó', profi: 'Profi' } as const;
export type VrExp = keyof typeof VR_EXP;
const QUEST: Device[] = ['quest3', 'quest3s', 'quest2', 'quest_pro'];
const ACCESS_LABEL = { link: 'build-link a levélben', kulcs: 'kulcs a levélben', melleklet: 'build-melléklet a levélben' } as const;
export type Access = keyof typeof ACCESS_LABEL;
export { ACCESS_LABEL };

// ---------------------------------------------------------------------------------------------
// Tiszta segédfüggvények
// ---------------------------------------------------------------------------------------------
/** Milyen eszközzel tesztelhető a játék (a játék platformjaiból). Üres = nem tudjuk → bármelyik. */
export function neededDevices(platforms: string[], group: string): Device[] {
  const t = platforms.join(' | ').toLowerCase();
  const out = new Set<Device>();
  if (/quest|meta|oculus|sidequest|app ?lab/.test(t)) QUEST.forEach((d) => out.add(d));
  if (/ps ?vr|playstation ?vr/.test(t)) out.add('psvr2');
  if (/steam ?vr|pc ?vr|pcvr|valve index|\bvive\b|windows mr|openxr/.test(t) || (group === 'vr' && /\bsteam\b|\bpc\b/.test(t))) out.add('pcvr');
  if (group === 'pc' && !out.size) { out.add('pc'); out.add('pcvr'); }
  if (/android|\bios\b|iphone|mobil/.test(t) && group !== 'vr') out.add('mobil');
  return [...out];
}

// Megbízható tárhelyek / boltok (V1.8 8.: „a buildet csak megbízható forrásból”) – előbb a tesztelésre szolgálók, a bolti oldal a végén.
const TRUSTED: [RegExp, number][] = [
  [/(^|\.)itch\.io$/, 0], [/^testflight\.apple\.com$/, 0], [/^(www\.)?sidequestvr\.com$/, 0], [/^drive\.google\.com$/, 0], [/^(www\.)?dropbox\.com$/, 0],
  [/^(www\.)?wetransfer\.com$/, 0], [/^we\.tl$/, 0], [/^onedrive\.live\.com$/, 0], [/^1drv\.ms$/, 0], [/^play\.google\.com$/, 1], [/^github\.com$/, 1],
  [/^(www\.)?(meta|oculus)\.com$/, 2], [/^store\.steampowered\.com$/, 2],
];
/** A levélből a megbízható tárhelyre mutató első link (https), különben null. */
export function trustedBuildLink(text: string): string | null {
  const found: { url: string; rank: number; i: number }[] = [];
  let i = 0;
  for (const m of text.matchAll(/https:\/\/[^\s<>"'()\[\]]+/g)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { continue; }
    const t = TRUSTED.find(([re]) => re.test(host));
    if (t) found.push({ url: url.slice(0, 500), rank: t[1], i: i++ });
  }
  found.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return found[0]?.url ?? null;
}
/** Kulcs-formátum (pl. Steam: XXXXX-XXXXX-XXXXX). Csak a jelenlétét nézzük – a kulcs maga sehova nem kerül. */
export const hasKeyPattern = (text: string) => detectKeys(text, { quoted: true }).length > 0 || [...text.matchAll(/\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,4}\b/g)].some((m) => /[A-Z]/.test(m[0]));
export const buildAttachment = (names: string[]) => names.some((n) => /\.(apk|zip|exe|7z|rar|msi|aab)$/i.test(n.trim()));

/** Milyen hozzáférés jött a levélben (null = semmi, vagy csak ígéret). */
export function accessFrom(body: string, attachmentNames: string[]): { access: Access; buildUrl: string; alsoKey: boolean } | null {
  if (!mentionsBuild(`${body}\n${attachmentNames.join('\n')}`)) return null;
  const link = trustedBuildLink(body);
  const key = hasKeyPattern(body);
  // Dani 2026-12-22: Windows-buildet nem próbálunk ki – abból nem lesz tesztjavaslat (Steam- / Quest-build kell)
  if (!key && !attachmentNames.some((n) => /\.(apk|aab)$/i.test(n.trim())) && windowsOnlyBuild(`${body}\n${attachmentNames.join('\n')}`)) return null;
  if (link) return { access: 'link', buildUrl: link, alsoKey: key };
  if (key) return { access: 'kulcs', buildUrl: '', alsoKey: true };
  if (buildAttachment(attachmentNames)) return { access: 'melleklet', buildUrl: '', alsoKey: false };
  return null;
}

export type TesterCand = { id: string; name: string; devices: string[]; vr_experience: VrExp; genres: string[]; available: boolean; max_open: number; open: number };
const EXP_PTS: Record<VrExp, number> = { kezdo: 0, halado: 1, profi: 2 };

/** Tesztelő kiválasztása: eszköz (kötelező, ha tudjuk), elérhető, van szabad kapacitása; utána tapasztalat + zsáner − leterheltség. */
export function pickTester(cands: TesterCand[], game: { platforms: string[]; platform_group: string; genre: string }):
  { tester: TesterCand; device: string; reasons: string[] } | { tester: null; why: string } {
  const need = neededDevices(game.platforms, game.platform_group);
  const genre = game.genre.toLowerCase();
  const ok: { t: TesterCand; device: string; score: number; reasons: string[] }[] = [];
  const blocked: string[] = [];   // név szerint, miért nem kaphatja meg magától
  const needLabel = [...new Set(need.map((d) => QUEST.includes(d) ? 'Meta Quest' : DEVICE_LABEL[d]))].join(' / ');
  for (const t of cands) {
    if (!t.available) { blocked.push(`${t.name} most nem ér rá`); continue; }
    const dev = need.length ? need.find((d) => t.devices.includes(d)) : t.devices[0];
    if (!dev) { blocked.push(`${t.name} profiljában nincs ${needLabel ? `megfelelő eszköz (${needLabel} kell)` : 'eszköz megadva'}`); continue; }   // eszköz nélküli profil sem kap magától feladatot
    if (t.open >= t.max_open) { blocked.push(`${t.name} már ${t.open} nyitott teszten dolgozik (egyszerre legfeljebb ${t.max_open} lehet nála)`); continue; }
    const g = t.genres.find((x) => x.trim() && genre.includes(x.trim().toLowerCase()));
    const reasons = [`eszköz: ${DEVICE_LABEL[dev] ?? dev}${need.length ? '' : ' (a játék platformja nem ismert)'}`, `VR-tapasztalat: ${VR_EXP[t.vr_experience]}`,
      ...(g ? [`kedvelt műfaj: ${g.trim()}`] : []), `nyitott feladat: ${t.open} / ${t.max_open}`];
    ok.push({ t, device: dev, score: EXP_PTS[t.vr_experience] + (g ? 2 : 0) - t.open * 1.5, reasons });
  }
  if (!ok.length) {
    if (!cands.length) return { tester: null, why: 'Még egyetlen tesztelő profilja sincs kitöltve (ezen az oldalon lent, a „Tesztelők” résznél).' };
    const more = blocked.length - 4;
    return { tester: null, why: `${blocked.slice(0, 4).join('; ')}${more > 0 ? `; és még ${more} tesztelő sem kaphatja meg` : ''}.` };
  }
  ok.sort((a, b) => b.score - a.score || a.t.open - b.t.open || a.t.name.localeCompare(b.t.name, 'hu'));
  return { tester: ok[0].t, device: ok[0].device, reasons: ok[0].reasons };
}

// ---------------------------------------------------------------------------------------------
// Beállítás + profilok
// ---------------------------------------------------------------------------------------------
export async function autoAssignEnabled(): Promise<boolean> {
  const r = await q1<{ value: { enabled?: boolean } }>(`SELECT value FROM app_settings WHERE key = 'qa.auto_assign'`);
  return r?.value?.enabled === true;
}
export async function setAutoAssign(enabled: boolean, u: Who & { id: string }) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Az automatikus kiosztást csak Admin kapcsolhatja.');
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('qa.auto_assign', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify({ enabled }), u.id]);
  await audit({ userId: u.id, action: enabled ? 'qa_auto_on' : 'qa_auto_off', entityType: 'app_settings', entityId: null });
}

/** A tesztelők (Tesztelő, Admin, Csapattag) a profilokkal és a nyitott feladatok számával. */
export async function testerCandidates(): Promise<(TesterCand & { role: string; has_profile: boolean; slack_user_id: string | null })[]> {
  return q(`SELECT u.id, u.name, u.role, u.slack_user_id, (p.user_id IS NOT NULL) AS has_profile, coalesce(p.devices, '{}') AS devices, coalesce(p.vr_experience, 'halado') AS vr_experience,
      coalesce(p.genres, '{}') AS genres, coalesce(p.available, false) AS available, coalesce(p.max_open, 2)::int AS max_open,
      (SELECT count(*) FROM qa_assignments a WHERE a.tester_id = u.id AND a.status IN ('assigned', 'in_progress'))::int AS open
    FROM users u LEFT JOIN qa_tester_profiles p ON p.user_id = u.id
    WHERE u.active AND u.role IN ('tesztelo', 'admin', 'csapattag') ORDER BY (u.role = 'tesztelo') DESC, u.name`);
}

export type ProfileInput = { devices: string[]; vrExperience: VrExp; genres: string[]; available: boolean; maxOpen: number };
/** Profil mentése: Admin / Csapattag bárkiét; a tesztelő a sajátjánál csak azt, hogy ráér-e. */
export async function saveProfile(userId: string, p: Partial<ProfileInput>, u: Who & { id: string }) {
  const manager = isQaManager(u);
  if (!manager && userId !== u.id) throw new ConflictError('FORBIDDEN', 'Más tesztelő profilját csak Admin vagy Csapattag módosíthatja.');
  if (!manager && Object.keys(p).some((k) => k !== 'available')) throw new ConflictError('FORBIDDEN', 'A saját profilodnál csak azt állíthatod, hogy ráérsz-e.');
  const target = await q1<{ role: string }>(`SELECT role FROM users WHERE id = $1 AND active`, [userId]);
  if (!target || !['tesztelo', 'admin', 'csapattag'].includes(target.role)) throw new ConflictError('BAD_TESTER', 'Ez a felhasználó nem lehet tesztelő.');
  const devices = p.devices ? [...new Set(p.devices.filter((d) => d in DEVICE_LABEL))] : null;
  const genres = p.genres ? [...new Set(p.genres.map((g) => g.trim().slice(0, 40)).filter(Boolean))].slice(0, 12) : null;
  await q(`INSERT INTO qa_tester_profiles (user_id, devices, vr_experience, genres, available, max_open, updated_by)
      VALUES ($1, coalesce($2, '{}'::text[]), coalesce($3, 'halado'), coalesce($4, '{}'::text[]), coalesce($5, true), coalesce($6, 2), $7)
    ON CONFLICT (user_id) DO UPDATE SET devices = coalesce($2, qa_tester_profiles.devices), vr_experience = coalesce($3, qa_tester_profiles.vr_experience),
      genres = coalesce($4, qa_tester_profiles.genres), available = coalesce($5, qa_tester_profiles.available), max_open = coalesce($6, qa_tester_profiles.max_open),
      updated_by = $7, updated_at = now()`,
    [userId, devices, p.vrExperience ?? null, genres, p.available ?? null, p.maxOpen ?? null, u.id]);
  await audit({ userId: u.id, action: 'qa_profile_saved', entityType: 'user', entityId: userId, details: { fields: Object.keys(p) } });
}

// ---------------------------------------------------------------------------------------------
// „Tesztelésre javasolt” – felismerés (worker) és döntés
// ---------------------------------------------------------------------------------------------
/** Új javaslatok a friss (30 napon belüli) bejövő levelekből – és a régiekből, ha a kulcsuk most került a kulcstárba. Egy játékhoz legfeljebb egy nyitott javaslat. */
export async function scanQaSuggestions(limit = 150): Promise<number> {
  const rows = await q<{ message_id: string; thread_id: string; game_id: string; game_name: string; body: string; names: string[]; old: boolean }>(
    `SELECT m.id AS message_id, m.thread_id, t.game_id, g.name AS game_name, m.body_text AS body, m.sent_at < now() - interval '3 days' AS old,
        coalesce((SELECT array_agg(a->>'name') FROM jsonb_array_elements(m.attachments) a), '{}') AS names
       FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id JOIN games g ON g.id = t.game_id
      WHERE m.direction = 'in' AND NOT m.is_automated 
        -- 30 napnál régebbi levél csak akkor, ha a kulcsa most került a kulcstárba, és még szabad (Dani 2026-12-22: „A regieket is kuldje ki”)
        AND (m.sent_at > now() - interval '30 days' OR EXISTS (SELECT 1 FROM game_keys k WHERE k.source_message_id = m.id AND k.status = 'szabad'))
        AND t.hidden_at IS NULL AND NOT t.internal AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.origin <> 'versenytars'
        AND NOT EXISTS (SELECT 1 FROM qa_suggestions s WHERE s.message_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM qa_suggestions s WHERE s.game_id = t.game_id AND (s.status = 'nyitott' OR s.decided_at > m.sent_at OR s.created_at > m.sent_at))
        AND NOT EXISTS (SELECT 1 FROM qa_assignments a WHERE a.game_id = t.game_id AND (a.status IN ('assigned', 'in_progress') OR a.created_at > m.sent_at))
      ORDER BY m.sent_at DESC LIMIT $1`, [limit]);
  let created = 0;
  const tell: string[] = [];   // akiről a kulcs átvétele még nem szólt
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.game_id)) continue;
    const imported = await importedCount(r.message_id);
    const acc = accessFrom(r.body, r.names ?? []) ?? (imported ? { access: 'kulcs' as const, buildUrl: '', alsoKey: true } : null);
    if (!acc) continue;
    seen.add(r.game_id);
    const ins = await q(`INSERT INTO qa_suggestions (game_id, thread_id, message_id, access, build_url, auto_note) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT DO NOTHING RETURNING id`, [r.game_id, r.thread_id, r.message_id, acc.access, acc.buildUrl,
      imported ? importedNote(imported, r.old) : acc.access === 'link' && acc.alsoKey ? 'Kulcs is érkezett a levélben – tedd a kulcstárba.' : acc.access === 'kulcs' ? 'Tedd a kulcsot a kulcstárba, és hagyd jóvá a kiadását.' : acc.access === 'melleklet' ? 'A mellékletet az app nem futtatja: tedd elérhetővé a tesztelőnek (pl. megosztott mappa), és add meg a linket.' : '']);
    if (ins.length) { created++; if (!imported) tell.push(r.game_name); }
  }
  if (tell.length) {
    await notifyManagers('Tesztelésre javasolt', tell.length === 1 ? `${tell[0]} – build / kulcs érkezett levélben.` : `${tell.length} játékhoz érkezett build / kulcs (${tell.slice(0, 3).join(', ')}${tell.length > 3 ? ', …' : ''}).`, '/teszteles#javasolt');
  }
  return created;
}

export type QaSuggestion = { id: string; game_id: string; game_name: string; access: Access; build_url: string; auto_note: string; escalated: boolean; created_at: Date;
  proposal: { testerId: string; testerName: string; device: string; reasons: string[] } | null; why: string | null };

/** Régen az elakadás oka a megjegyzésbe íródott, és ott elavult; most a kártya frissen számolja. */
const OLD_WHY = /^Nincs (szabad tesztelő|tesztelő-profil)/;

/** Nyitott javaslatok (Admin / Csapattag) – a javasolt tesztelővel. */
export async function openSuggestions(u: Who, gameId?: string | null): Promise<QaSuggestion[]> {
  if (!isQaManager(u)) return [];
  const rows = await q<{ id: string; game_id: string; game_name: string; access: Access; build_url: string; auto_note: string; escalated_at: Date | null; created_at: Date;
    platforms: string[]; platform_group: string; genre: string }>(
    `SELECT s.id, s.game_id, g.name AS game_name, s.access, s.build_url, s.auto_note, s.escalated_at, s.created_at, g.platforms, g.platform_group, g.genre
       FROM qa_suggestions s JOIN games g ON g.id = s.game_id WHERE s.status = 'nyitott' AND ($1::uuid IS NULL OR s.game_id = $1) ORDER BY s.created_at DESC LIMIT 50`, [gameId ?? null]);
  if (!rows.length) return [];
  const cands = (await testerCandidates()).filter((c) => c.has_profile);
  return rows.map((r) => {
    const p = pickTester(cands, r);
    return { id: r.id, game_id: r.game_id, game_name: r.game_name, access: r.access, build_url: r.build_url, auto_note: OLD_WHY.test(r.auto_note) ? '' : r.auto_note, escalated: !!r.escalated_at, created_at: r.created_at,
      proposal: p.tester ? { testerId: p.tester.id, testerName: p.tester.name, device: p.device ? DEVICE_LABEL[p.device] ?? p.device : '', reasons: p.reasons } : null,
      why: p.tester ? null : p.why };
  });
}

export { AUTO_BRIEF };

async function assignFromSuggestion(s: { id: string; game_id: string; access: Access; build_url: string }, testerId: string, device: string, byId: string | null, reasons: string[]) {
  const r = await insertAssignment({ gameId: s.game_id, testerId, platform: device ? DEVICE_LABEL[device] ?? device : '', buildUrl: s.build_url, brief: AUTO_BRIEF }, byId,
    { auto: byId === null, reasons });
  const upd = await q(`UPDATE qa_suggestions SET status = 'kiosztva', assignment_id = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'nyitott' RETURNING id`, [s.id, r.id, byId]);
  // kulcs nélküli (link) feladat: a Slack-főüzenet a sorba kerül (próbaüzem / STOP / éles a Slack-beállítás szerint); kulcsnál az Admin jóváhagyása küldi
  if (upd.length && s.access === 'link') await enqueue('qa_main', r.id, `qa_main:${r.id}`, byId);
  return r;
}

/** Egy kattintásos kiosztás (Admin / Csapattag) – a javasolt vagy a kiválasztott tesztelőnek. */
export async function assignSuggestion(id: string, testerId: string | null, u: Who & { id: string }) {
  if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'Tesztfeladatot Admin vagy Csapattag oszthat ki.');
  const s = await q1<{ id: string; game_id: string; access: Access; build_url: string; status: string; platforms: string[]; platform_group: string; genre: string }>(
    `SELECT s.id, s.game_id, s.access, s.build_url, s.status, g.platforms, g.platform_group, g.genre FROM qa_suggestions s JOIN games g ON g.id = s.game_id WHERE s.id = $1`, [id]);
  if (!s) throw new ConflictError('NOT_FOUND', 'Nincs ilyen javaslat.');
  if (s.status !== 'nyitott') throw new ConflictError('STATE', 'Ezt a javaslatot már elintézték.');
  let device = '';
  let reasons: string[] = ['kézi kiosztás a javaslatból'];
  if (!testerId) {
    const p = pickTester((await testerCandidates()).filter((c) => c.has_profile), s);
    if (!p.tester) throw new ConflictError('NO_TESTER', `${p.why} Válassz tesztelőt kézzel.`);
    testerId = p.tester.id; device = p.device; reasons = p.reasons;
  } else {
    const need = neededDevices(s.platforms, s.platform_group);
    const prof = await q1<{ devices: string[] }>(`SELECT devices FROM qa_tester_profiles WHERE user_id = $1`, [testerId]);
    device = (need.length ? need.find((d) => prof?.devices.includes(d)) : prof?.devices[0]) ?? '';
  }
  return assignFromSuggestion(s, testerId, device, u.id, reasons);
}

export async function dismissSuggestion(id: string, u: Who & { id: string }) {
  if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  const r = await q(`UPDATE qa_suggestions SET status = 'elvetve', decided_by = $2, decided_at = now() WHERE id = $1 AND status = 'nyitott' RETURNING id`, [id, u.id]);
  if (!r.length) throw new ConflictError('STATE', 'Ezt a javaslatot már elintézték.');
  await audit({ userId: u.id, action: 'qa_suggestion_dismissed', entityType: 'qa_suggestion', entityId: id });
}

/** Automatikus kiosztás (worker, csak ha az admin bekapcsolta): link vagy kulcs esetén; ha nincs szabad tesztelő, egyszer szól az embereknek. */
export async function autoAssignTick(limit = 10): Promise<{ assigned: number; escalated: number }> {
  if (!(await autoAssignEnabled())) return { assigned: 0, escalated: 0 };
  if (await isStopped('workers')) return { assigned: 0, escalated: 0 };   // vészleállítás (háttérfolyamatok): nincs automatikus kiosztás
  const rows = await q<{ id: string; game_id: string; game_name: string; access: Access; build_url: string; escalated_at: Date | null; platforms: string[]; platform_group: string; genre: string }>(
    `SELECT s.id, s.game_id, g.name AS game_name, s.access, s.build_url, s.escalated_at, g.platforms, g.platform_group, g.genre
       FROM qa_suggestions s JOIN games g ON g.id = s.game_id WHERE s.status = 'nyitott' AND s.access IN ('link', 'kulcs') ORDER BY s.created_at LIMIT $1`, [limit]);
  let assigned = 0, escalated = 0;
  for (const s of rows) {
    const cands = (await testerCandidates()).filter((c) => c.has_profile);
    const p = pickTester(cands, s);
    if (!p.tester) {
      if (!s.escalated_at) {
        await q(`UPDATE qa_suggestions SET escalated_at = now() WHERE id = $1`, [s.id]);
        await notifyManagers('Teszt vár kiosztásra', `${s.game_name} – még senki nem kapta meg. ${p.why} Kioszthatod te, vagy ha vársz, magától megkapja az első szabad tesztelő, akinek megvan hozzá az eszköze.`, '/teszteles#javasolt');
        escalated++;
      }
      continue;
    }
    try {
      const r = await assignFromSuggestion(s, p.tester.id, p.device, null, p.reasons);
      assigned++;
      // ha a kulcs már a kulcstárban van (levélből átvéve vagy kézzel), nincs teendő: a 12 órás javaslat külön szól
      if (s.access === 'kulcs' && !(await q1(`SELECT 1 AS x FROM game_keys WHERE game_id = $1 AND status = 'szabad' LIMIT 1`, [s.game_id]))) {
        await notifyManagers('Kulcs érkezett – tedd a kulcstárba', `${s.game_name}: a feladat kiosztva ${p.tester.name} részére; a kulcsot tedd a kulcstárba – ha az automatikus kulcskiadás be van kapcsolva, 12 óra múlva magától kiadom (addig leállíthatod), különben hagyd jóvá a kiadását.`, `/teszteles/${r.id}`);
      }
    } catch (e) {
      // pl. közben kézzel kiosztották – a javaslat nyitva marad, a következő körben újra nézzük
      await q(`UPDATE qa_suggestions SET auto_note = $2 WHERE id = $1`, [s.id, `Automatikus kiosztás nem sikerült: ${(e as Error).message}`.slice(0, 300)]);
    }
  }
  return { assigned, escalated };
}

/** A „Tesztelésre javasolt” jelzés a Játékok kártyáihoz (csak Admin / Csapattag kapja). */
export async function suggestedGames(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  return new Set((await q<{ game_id: string }>(`SELECT game_id FROM qa_suggestions WHERE status = 'nyitott' AND game_id = ANY($1)`, [ids])).map((r) => r.game_id));
}
