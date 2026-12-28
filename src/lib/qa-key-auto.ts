import { audit } from './audit';
import { q, q1, tx } from './db';
import { ConflictError } from './errors';
import { isAdmin, isQaManager, type Who } from './permissions';
import { releaseKey } from './qa';
import { notifyAdmins } from './rule-conflicts';
import { isStopped } from './stops';
import { budapestDay } from './time';

/**
 * 8. QA – automatikus tesztkulcs-kiadás 12 órás javaslattal (migráció 106; Dani 2026-12-21: „amit tudsz kulcsot kapcsold be oke de ezeknel 12ora legyen”,
 * 2026-12-22: „Igen mehet”). TUDATOS ELTÉRÉS: eddig a kiadást csak Admin hagyhatta jóvá.
 *  1. A worker a nyitott, még ki nem adott kulcsú tesztfeladatokhoz szabad kulcsot csatol a kulcstárból (vagy a már csatoltat használja),
 *     és javaslatot nyit: 12 óra múlva kiadja. Az adminok értesítést kapnak (app + push).
 *  2. 12 órán belül: „Kiadás most” (= a meglévő admin-jóváhagyás) vagy „Ne add ki” (a kulcs visszakerül a kulcstárba, ehhez a feladathoz
 *     többé nem javasol). Ha senki nem dönt, a lejáratkor minden feltételt frissen újranéz, és kiadja – különben „elavult”.
 *  Korlátok: csak aktív tesztelő, kitöltött profillal és Slack-azonosítóval; feladatonként egy kulcs; napi felső határ (alap 10);
 *  lejárt kulcs soha; a „Háttérfolyamatok” vészleállítás és a kikapcsoló megállítja. A nyers kulcs továbbra is csak a tesztelőnek látszik.
 */

export const AUTO_KEY_HOURS = 12;
export const AUTO_KEY_DEFAULT_MAX = 10;
const OPEN = ['assigned', 'in_progress'];

export type AutoKeySettings = { enabled: boolean; dailyMax: number };
export async function autoKeySettings(): Promise<AutoKeySettings> {
  const r = await q1<{ value: { enabled?: boolean; dailyMax?: number } }>(`SELECT value FROM app_settings WHERE key = 'qa.auto_key'`);
  const m = Number(r?.value?.dailyMax);
  return { enabled: r?.value?.enabled === true, dailyMax: Number.isInteger(m) && m >= 1 && m <= 50 ? m : AUTO_KEY_DEFAULT_MAX };
}
export async function setAutoKey(p: Partial<AutoKeySettings>, u: Who & { id: string }) {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'Az automatikus kulcskiadást csak Admin állíthatja.');
  if (p.dailyMax !== undefined && (!Number.isInteger(p.dailyMax) || p.dailyMax < 1 || p.dailyMax > 50)) throw new ConflictError('BAD_MAX', 'A napi határ 1 és 50 közötti egész szám.');
  const next = { ...(await autoKeySettings()), ...p };
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('qa.auto_key', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(next), u.id]);
  // kikapcsoláskor a nyitott javaslatok nem mennek ki magától (a kulcs csatolva marad – kézzel kiadható vagy leválasztható)
  if (!next.enabled) await q(`UPDATE qa_key_proposals SET status = 'elavult', note = 'Az automatikus kulcskiadást kikapcsolták.', decided_by = $1, decided_at = now() WHERE status = 'nyitott'`, [u.id]);
  await audit({ userId: u.id, action: 'qa_auto_key_set', entityType: 'app_settings', entityId: null, details: next });
  return next;
}

/** A tesztelő kulcsa melyik platformra kell (a feladat eszközéből). null = nem tudjuk. */
export function keyPlatformFor(device: string): string | null {
  const d = device.toLowerCase();
  if (/quest/.test(d)) return 'meta_quest';
  if (/ps ?vr/.test(d)) return 'psvr2';
  if (/pc|steam/.test(d)) return 'steam';
  return null;
}
/** A szabad kulcsok közül a megfelelő platformú; „egyéb” csak ha nincs pontos; ismeretlen eszköznél csak ha minden kulcs egy platformé. */
export function pickKey<K extends { id: string; platform: string }>(keys: K[], device: string): K | null {
  if (!keys.length) return null;
  const want = keyPlatformFor(device);
  if (want) return keys.find((k) => k.platform === want) ?? keys.find((k) => k.platform === 'egyeb') ?? null;
  return new Set(keys.map((k) => k.platform)).size === 1 ? keys[0] : null;
}

type Cand = { id: string; game_id: string; game_name: string; platform: string; key_id: string | null; key_status: string | null; key_expired: boolean;
  tester_id: string; tester_name: string; tester_active: boolean; tester_role: string; has_profile: boolean; slack_user_id: string | null };

/** Miért nem adható ki magától (null = kiadható). */
export function holdReason(c: Pick<Cand, 'tester_active' | 'tester_role' | 'has_profile' | 'slack_user_id'>): string | null {
  if (!c.tester_active || !['tesztelo', 'admin', 'csapattag'].includes(c.tester_role)) return 'a tesztelő nem aktív';
  if (!c.has_profile) return 'a tesztelőnek nincs profilja (Tesztelés → Tesztelők)';
  if (!c.slack_user_id) return 'a tesztelőnek nincs Slack-azonosítója (Tesztelés → Tesztelők)';
  return null;
}

const CAND_SQL = `SELECT a.id, a.game_id, g.name AS game_name, a.platform, a.key_id, k.status AS key_status,
    (k.expires_on IS NOT NULL AND k.expires_on < $1::date) AS key_expired,
    a.tester_id, t.name AS tester_name, t.active AS tester_active, t.role AS tester_role, (p.user_id IS NOT NULL) AS has_profile, t.slack_user_id
  FROM qa_assignments a JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id
  LEFT JOIN qa_tester_profiles p ON p.user_id = a.tester_id LEFT JOIN game_keys k ON k.id = a.key_id`;

/** A Tesztelés oldalnak: a nyitott feladatok, amelyekhez van (vagy lenne) kulcs, de magától nem adható ki – és miért. */
export async function autoKeyHolds(): Promise<{ assignmentId: string; gameName: string; testerName: string; why: string }[]> {
  const rows = await q<Cand & { has_free: boolean }>(`${CAND_SQL.replace('SELECT a.id,', `SELECT EXISTS (SELECT 1 FROM game_keys f WHERE f.game_id = a.game_id AND f.status = 'szabad'
      AND (f.expires_on IS NULL OR f.expires_on >= $1::date)) AS has_free, a.id,`)}
    WHERE a.status = ANY($2) AND a.key_approved_at IS NULL AND NOT a.auto_key_blocked
      AND NOT EXISTS (SELECT 1 FROM qa_key_proposals x WHERE x.assignment_id = a.id AND x.status = 'nyitott')
    ORDER BY a.created_at LIMIT 50`, [budapestDay(new Date()), OPEN]);
  return rows.filter((r) => r.key_id || r.has_free).map((r) => ({ assignmentId: r.id, gameName: r.game_name, testerName: r.tester_name, why: holdReason(r) ?? '' }))
    .filter((r) => r.why);
}

/** Új javaslatok: szabad kulcs csatolása + 12 órás határidő + értesítés.
 *  „Nem működik a kulcs” (Dani 2026-12-27): az első cserekulcsnál nincs várakozás – a kiadást ehhez a tesztelőhöz már jóváhagyták; a másodiktól a szokásos 12 óra. */
export async function proposeKeys(limit = 20, onlyAssignment: string | null = null): Promise<{ proposed: number }> {
  const s = await autoKeySettings();
  if (!s.enabled || await isStopped('workers')) return { proposed: 0 };
  const day = budapestDay(new Date());
  const rows = await q<Cand>(`${CAND_SQL}
    WHERE a.status = ANY($2) AND a.key_approved_at IS NULL AND NOT a.auto_key_blocked
      AND NOT EXISTS (SELECT 1 FROM qa_key_proposals x WHERE x.assignment_id = a.id AND x.status IN ('nyitott', 'leallitva')) AND ($4::uuid IS NULL OR a.id = $4)
    ORDER BY a.created_at LIMIT $3`, [day, OPEN, limit, onlyAssignment]);
  let proposed = 0;
  const lines: string[] = [];
  for (const r of rows) {
    if (holdReason(r)) continue;
    const kp = await q<{ status: string }>(`SELECT status FROM qa_key_problems WHERE assignment_id = $1`, [r.id]);
    const hours = kp.length === 1 && kp[0].status === 'nyitott' ? 0 : AUTO_KEY_HOURS;
    const made = await tx(async (c) => {
      const a = (await c.query<{ status: string; key_id: string | null; key_approved_at: Date | null; auto_key_blocked: boolean; game_id: string; platform: string }>(
        `SELECT status, key_id, key_approved_at, auto_key_blocked, game_id, platform FROM qa_assignments WHERE id = $1 FOR UPDATE`, [r.id])).rows[0];
      if (!a || !OPEN.includes(a.status) || a.key_approved_at || a.auto_key_blocked) return false;
      let keyId = a.key_id;
      if (keyId) {
        const k = (await c.query<{ status: string; expired: boolean }>(`SELECT status, (expires_on IS NOT NULL AND expires_on < $2::date) AS expired FROM game_keys WHERE id = $1`, [keyId, day])).rows[0];
        if (!k || k.status !== 'kiosztva' || k.expired) return false;   // a már csatolt, de lejárt / furcsa állapotú kulcsot ember nézze meg
      } else {
        const free = (await c.query<{ id: string; platform: string }>(`SELECT id, platform FROM game_keys WHERE game_id = $1 AND status = 'szabad'
          AND (expires_on IS NULL OR expires_on >= $2::date) ORDER BY expires_on NULLS LAST, created_at FOR UPDATE SKIP LOCKED`, [a.game_id, day])).rows;
        const k = pickKey(free, a.platform);
        if (!k) return false;
        keyId = k.id;
        await c.query(`UPDATE game_keys SET status = 'kiosztva', assignment_id = $2 WHERE id = $1`, [keyId, r.id]);
        await c.query(`UPDATE qa_assignments SET key_id = $2, updated_at = now() WHERE id = $1`, [r.id, keyId]);
      }
      const ins = await c.query<{ id: string }>(`INSERT INTO qa_key_proposals (assignment_id, key_id, due_at) VALUES ($1, $2, now() + make_interval(hours => $3))
        ON CONFLICT DO NOTHING RETURNING id`, [r.id, keyId, hours]);
      if (!ins.rows.length) return false;
      await audit({ userId: null, action: 'qa_key_proposed', entityType: 'qa_assignment', entityId: r.id, details: { proposalId: ins.rows[0].id, keyId, hours } }, c);
      return true;
    });
    if (made) { proposed++; if (hours) lines.push(`${r.game_name} → ${r.tester_name}`); }
  }
  if (lines.length) {
    await notifyAdmins(`Tesztkulcs kiadása ${AUTO_KEY_HOURS} óra múlva`,
      `${lines.slice(0, 5).join(', ')}${lines.length > 5 ? ` és még ${lines.length - 5}` : ''}. Ha nem állítod le, ${AUTO_KEY_HOURS} óra múlva magától kiadom a tesztelőnek.`,
      '/teszteles#kulcskiadas');
  }
  return { proposed };
}

/** Levélből átvett kulcs (migráció 109): a levelezés még mindig ehhez a játékhoz tartozik, és nincs elrejtve (pl. spam). Kézi kulcsnál mindig igaz. */
export async function sourceStillFits(keyId: string): Promise<boolean> {
  const r = await q1<{ ok: boolean }>(`SELECT (m.id IS NULL OR (t.game_id IS NOT DISTINCT FROM k.game_id AND t.hidden_at IS NULL AND NOT t.internal)) AS ok
    FROM game_keys k LEFT JOIN mail_messages m ON m.id = k.source_message_id LEFT JOIN mail_threads t ON t.id = m.thread_id WHERE k.id = $1`, [keyId]);
  return r?.ok === true;
}

/** A lejárt javaslatok végrehajtása – minden feltétel frissen; ami közben megváltozott, „elavult”. */
export async function executeDueKeys(limit = 20, onlyAssignment: string | null = null): Promise<{ released: number; stale: number; capped: number }> {
  const s = await autoKeySettings();
  if (!s.enabled || await isStopped('workers')) return { released: 0, stale: 0, capped: 0 };
  const day = budapestDay(new Date());
  const due = await q<{ id: string; assignment_id: string; key_id: string | null }>(
    `SELECT id, assignment_id, key_id FROM qa_key_proposals WHERE status = 'nyitott' AND due_at <= now() AND ($2::uuid IS NULL OR assignment_id = $2) ORDER BY due_at LIMIT $1`, [limit, onlyAssignment]);
  let released = 0, stale = 0, capped = 0;
  const done: string[] = [];
  for (const p of due) {
    const used = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM qa_key_proposals WHERE status = 'magatol'
      AND (decided_at AT TIME ZONE 'Europe/Budapest')::date = $1::date`, [day]))!.n;
    if (used >= s.dailyMax) { capped++; continue; }   // a határidő lejárt, de ma már nem – holnap megy
    const c = await q1<Cand>(`${CAND_SQL} WHERE a.id = $2`, [day, p.assignment_id]);
    const assignment = await q1<{ status: string; key_id: string | null; key_approved_at: Date | null; auto_key_blocked: boolean }>(
      `SELECT status, key_id, key_approved_at, auto_key_blocked FROM qa_assignments WHERE id = $1`, [p.assignment_id]);
    const why = !c || !assignment ? 'a feladat már nincs meg'
      : !OPEN.includes(assignment.status) ? 'a feladat már nem nyitott'
      : assignment.auto_key_blocked ? 'leállítva'
      : !p.key_id || assignment.key_id !== p.key_id ? 'közben másik kulcsot csatoltak, vagy leválasztották'
      : c.key_status !== 'kiosztva' ? 'a kulcs állapota megváltozott'
      : c.key_expired ? 'a kulcs lejárt'
      : !(await sourceStillFits(p.key_id)) ? 'a kulcs levele közben másik játékhoz került, leválasztották vagy elrejtették'
      : holdReason(c);
    if (why) {
      await q(`UPDATE qa_key_proposals SET status = 'elavult', note = $2, decided_at = now() WHERE id = $1 AND status = 'nyitott'`, [p.id, why]);
      stale++;
      continue;
    }
    try {
      const r = await releaseKey(p.assignment_id, null, { proposalId: p.id });
      if (r.approved) { released++; done.push(`${c!.game_name} → ${c!.tester_name}`); }
    } catch (e) {
      await q(`UPDATE qa_key_proposals SET status = 'elavult', note = $2, decided_at = now() WHERE id = $1 AND status = 'nyitott'`,
        [p.id, `Nem sikerült kiadni: ${(e as Error).message}`.slice(0, 300)]);
      stale++;
    }
  }
  if (done.length) await notifyAdmins('Tesztkulcs kiadva (magától)', `${done.slice(0, 5).join(', ')}${done.length > 5 ? ` és még ${done.length - 5}` : ''} – ${AUTO_KEY_HOURS} órán belül senki nem állította le (hibás kulcs cseréjénél nincs várakozás).`, '/teszteles#kulcskiadas');
  if (capped) await notifyAdmins('Napi kulcskiadási határ elérve', `Ma már ${s.dailyMax} kulcs ment ki magától; ${capped} javaslat holnap megy, ha nem döntesz előbb.`, '/teszteles#kulcskiadas').catch(() => {});
  return { released, stale, capped };
}

/** „Ne add ki” (Admin / Csapattag): a még meg nem nézett kulcs visszakerül a kulcstárba; ehhez a feladathoz többé nem javasol. */
export async function stopKeyProposal(assignmentId: string, u: Who & { id: string }) {
  if (!isQaManager(u)) throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  await tx(async (c) => {
    const p = (await c.query<{ id: string; key_id: string | null }>(`SELECT id, key_id FROM qa_key_proposals WHERE assignment_id = $1 AND status = 'nyitott' FOR UPDATE`, [assignmentId])).rows[0];
    if (!p) throw new ConflictError('STATE', 'Ehhez a feladathoz nincs nyitott kulcs-javaslat.');
    await c.query(`UPDATE qa_key_proposals SET status = 'leallitva', decided_by = $2, decided_at = now(), note = 'Leállítva („Ne add ki”).' WHERE id = $1`, [p.id, u.id]);
    await c.query(`UPDATE qa_assignments SET auto_key_blocked = true, updated_at = now() WHERE id = $1`, [assignmentId]);
    if (p.key_id) {
      const back = await c.query(`UPDATE game_keys SET status = 'szabad', assignment_id = NULL WHERE id = $1 AND status = 'kiosztva' AND revealed_count = 0 RETURNING id`, [p.key_id]);
      if (back.rows.length) await c.query(`UPDATE qa_assignments SET key_id = NULL WHERE id = $1 AND key_id = $2 AND key_approved_at IS NULL`, [assignmentId, p.key_id]);
    }
    await audit({ userId: u.id, action: 'qa_key_proposal_stopped', entityType: 'qa_assignment', entityId: assignmentId, details: { proposalId: p.id } }, c);
  });
}

export type KeyProposalView = { id: string; assignment_id: string; game_name: string; tester_name: string; key_hint: string | null; platform: string | null; due_at: Date };
/** A nyitott javaslatok (Tesztelés oldal, Ma oldal) – a kulcsból csak az utolsó 4 karakter. */
export async function openKeyProposals(): Promise<KeyProposalView[]> {
  return q<KeyProposalView>(`SELECT p.id, p.assignment_id, g.name AS game_name, t.name AS tester_name, '••••' || k.key_hint AS key_hint, k.platform, p.due_at
    FROM qa_key_proposals p JOIN qa_assignments a ON a.id = p.assignment_id JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id
    LEFT JOIN game_keys k ON k.id = p.key_id
    WHERE p.status = 'nyitott' AND a.status = ANY($1) ORDER BY p.due_at`, [OPEN]);
}
export async function keyProposalFor(assignmentId: string): Promise<{ id: string; due_at: Date } | null> {
  return q1(`SELECT id, due_at FROM qa_key_proposals WHERE assignment_id = $1 AND status = 'nyitott'`, [assignmentId]);
}
