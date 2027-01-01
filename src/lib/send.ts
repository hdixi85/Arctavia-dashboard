import { createHash, randomBytes } from 'node:crypto';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { isValidEmail, normEmail, uniq } from './email';
import { type DraftRow, markThreadRead, type MessageRow, recomputeThread, type ThreadRow } from './inbox';
import { lastRealMessage, onlyInternalSince } from './internal-out';
import { incompleteParts } from './placeholders';
import { optedOutAmong } from './optout';
import { mailProvider } from './mail';
import { ProviderTimeoutError } from './mail/types';
import { type ConfigProblem, checkSendConfig, getSendConfig } from './settings';
import { EMAIL_STOP_MESSAGE, emailStopped } from './stops';
import { within } from './within';

// ---------------------------------------------------------------------------------------------
// Előnézet és ellenőrzések
// ---------------------------------------------------------------------------------------------
export type IndividualReason = 'ismeretlen_cimzett' | 'frissult_szal' | 'kockazat' | 'kezi_tervezet' | 'leiratkozott' | 'dontes_utkozik' | 'atiras_var';
export const INDIVIDUAL_LABEL: Record<IndividualReason, string> = {
  ismeretlen_cimzett: 'Ismeretlen címzett (nem szerepel a szálban)',
  frissult_szal: 'Ez a válasz még az új levél előtt készült – előbb írasd át, hogy az új levelet is figyelembe vegye',
  kockazat: 'Jogi, pénzügyi, szerződéses vagy tisztázatlan vállalás',
  kezi_tervezet: 'Üres vagy kézi tervezet',
  leiratkozott: 'A címzett kérte, hogy ne keressük (leiratkozási lista)',
  dontes_utkozik: 'A döntésed mást mond, mint ez a levél (továbbvitted, de a levél elutasítás – vagy az elutasítás már folyamatban van)',
  atiras_var: 'Átírást kértél („Mit változtassak?”), és az még nem készült el',
};
/** 2026-12-28: a „Minden OK” ezeket sem viheti el – az ember döntése vagy kérése mást mond, mint a kész szöveg (d: drafts, t: mail_threads). */
export const DECISION_CONFLICT_SQL = `EXISTS (SELECT 1 FROM lead_choices l WHERE l.thread_id = t.id AND (l.choice = 'elutasit' AND l.status IN ('level_keszul', 'varakozik', 'kuldes')
  OR l.choice = 'tovabb' AND l.status = 'kesz' AND d.auto_category IN ('elutasitas', 'lezaras')))`;
export const REWRITE_OPEN_SQL = `EXISTS (SELECT 1 FROM coach_requests r WHERE r.status = 'var' AND (r.thread_id = t.id OR t.id = ANY(r.targets)))`;

export type Preview = {
  draftId: string; threadId: string; version: number; expectedLastMessageId: string;
  from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string;
  problems: ConfigProblem[];            // beállítási hiba → küldés blokkolva
  blockers: string[];                   // tartalmi akadály (pl. kitöltendő rész) → küldés blokkolva
  individualReasons: IndividualReason[]; // kötegből kizárva, csak egyedi nézetből hagyható jóvá
  riskFlags: string[];
  /** Márk hogyan kap másolatot ebben a levélben: CC, BCC, már címzett, vagy nem kap (kivették). */
  markCopy: 'cc' | 'bcc' | 'cimzett' | null;
  /** Leiratkozott címzettek: csak egyenként, tudatos megerősítéssel küldhető nekik (pl. ha ő írt nekünk kérdést). */
  optedOut: string[];
};

let cachedCanSend: { at: number; from: string; ok: boolean } | null = null;
async function canSendAs(from: string): Promise<boolean> {
  if (cachedCanSend && cachedCanSend.from === from && Date.now() - cachedCanSend.at < 60_000) return cachedCanSend.ok;
  const ok = await mailProvider().canSendAs(from);
  // csak az igen marad meg: egy pillanatnyi Google-hiba ne tiltsa még egy percig a küldést
  cachedCanSend = ok ? { at: Date.now(), from, ok } : null;
  return ok;
}
/** Ennyit vár az előnézet a Google-re. */
export const PREVIEW_WAIT_MS = 2_500;
/**
 * Előnézethez (Dani 2027-01-01: „Ez nem tolt be”): a levél szövege és a címzettek ne várjanak a Google-re. Ha nincs időben válasz, az előnézet
 * enélkül jelenik meg – a feladói jogosultságot a küldés (approveAndSend) változatlanul, kivárva ellenőrzi.
 */
async function canSendForPreview(from: string): Promise<boolean> {
  return (await within(canSendAs(from), PREVIEW_WAIT_MS)) ?? true;
}
export function resetSendAsCache() { cachedCanSend = null; }

export async function sendConfigProblems(): Promise<ConfigProblem[]> {
  const cfg = await getSendConfig();
  const st = await mailProvider().status();
  if (!st.connected) {
    // nincs kapcsolat → ezt mondjuk, ne félrevezető jogosultsági hibát
    return [...checkSendConfig(cfg, true), { code: 'MAIL_NOT_CONNECTED', message: `A levelezés nincs csatlakoztatva: ${st.detail}` }];
  }
  return checkSendConfig(cfg, isValidEmail(cfg.fromAddress) ? await canSendAs(cfg.fromAddress) : false);
}

/** A tervezet a szál legutolsó állapotára épül-e. Válasznál: az utolsó levél a megválaszolt bejövő; utánkövetésnél: a saját utolsó levelünk. */
// 2026-12-26 (Minta Stúdió): a „last” az utolsó ÉRDEMI levél – a csak csapatnak szóló belső továbbítás nem avultatja el a tervezetet (internal-out.ts)
function isFresh(d: Pick<DraftRow, 'reply_to_message_id' | 'source'>, t: { last_message_id: string | null; last_inbound_id: string | null }): boolean {
  if (d.source === 'utankovetes') return !!t.last_message_id && d.reply_to_message_id === t.last_message_id;
  // QA 2. rész (2026-12-20): a tesztelés utáni visszajelzés a saját utolsó levelünkre épülhet (a „kipróbáljuk” után) – friss, ha azóta semmi nem jött
  if (t.last_message_id && d.reply_to_message_id === t.last_message_id) return true;
  return d.reply_to_message_id === t.last_inbound_id && (!t.last_message_id || t.last_message_id === t.last_inbound_id);
}

type Runner = { query: (sql: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
/**
 * Dani 2026-12-28 (teszt utáni levél: „azt irja azota mar kaptunk tole levelet pedig nem”): ha az utolsó bejövő levélre már válaszoltunk, és UTÁNA írunk
 * még egy levelet (teszt utáni döntés, új kulcs kérése, kézi válasz), a tervezet arra a bejövő levélre épül, a szál vége viszont a mi régebbi levelünk.
 * Ez friss – feltéve, hogy a tervezet szövege a saját levelünk után készült. Ha a miénk később került a szálba (pl. valaki a Gmailből válaszolt), elavult.
 */
async function freshDraft(d: DraftRow, t: { last_message_id: string | null; last_inbound_id: string | null }, c?: Runner): Promise<boolean> {
  if (isFresh(d, t)) return true;
  if (d.source === 'utankovetes' || !t.last_message_id || d.reply_to_message_id !== t.last_inbound_id) return false;
  const sql = `SELECT 1 FROM mail_messages m JOIN drafts d ON d.id = $1 WHERE m.id = $2 AND m.direction = 'out'
    AND m.created_at < greatest(d.created_at, (SELECT max(v.created_at) FROM draft_versions v WHERE v.draft_id = d.id AND v.source = 'coach'))`;
  const args = [d.id, t.last_message_id];
  return (c ? (await c.query(sql, args)).rows : await q(sql, args)).length > 0;
}

/** canSend: már ismert feladói jogosultság (köteg); quick: csak megjelenítéshez, a Google-re legfeljebb PREVIEW_WAIT_MS-ig vár. Küldés előtt egyik sem használható. */
export async function preview(draftId: string, opts: { quick?: boolean; canSend?: boolean } = {}): Promise<Preview | null> {
  const d = await q1<DraftRow>('SELECT * FROM drafts WHERE id = $1', [draftId]);
  if (!d) return null;
  const t = await q1<ThreadRow>('SELECT * FROM mail_threads WHERE id = $1', [d.thread_id]);
  if (!t) return null;
  const cfg = await getSendConfig();
  // Márk alapból másolatot kap (V1.8: alapból CC, admin BCC-re állíthatja – egyszerre csak az egyik); tervezetenként kivehető –
  // ha kivették, a hiányzó/hibás másolat-cím sem blokkol. Ha Márk már címzett, nem kap még egy másolatot.
  const copyOn = (d as DraftRow & { bcc_on?: boolean }).bcc_on !== false;
  const problems = checkSendConfig(cfg, isValidEmail(cfg.fromAddress) ? opts.canSend ?? await (opts.quick ? canSendForPreview : canSendAs)(cfg.fromAddress) : false)
    .filter((p) => copyOn || !p.code.startsWith('BCC_'));
  const to = uniq(d.to_addrs);
  const ownCc = uniq(d.cc_addrs, to);
  const mark = copyOn && isValidEmail(cfg.bccAddress) ? normEmail(cfg.bccAddress) : null;
  const markListed = !!mark && [...to, ...ownCc].includes(mark);
  const cc = mark && cfg.copyMode === 'cc' && !markListed ? [...ownCc, mark] : ownCc;
  const bcc = mark && cfg.copyMode === 'bcc' && !markListed ? [mark] : [];
  const blockers: string[] = [];
  if (d.status !== 'aktiv') blockers.push('A tervezet már nem aktuális.');
  if (!to.length) blockers.push('Nincs címzett.');
  const bad = [...to, ...ownCc].filter((x) => !isValidEmail(x));
  if (bad.length) blockers.push('Érvénytelen cím: ' + bad.join(', '));
  // V1.8: csak teljes tervezet küldhető – kitöltetlen sablonrész ({{név}}, [date], TODO …) a szerveren is blokkol, bármelyik útvonalról jön
  if (!d.body.trim()) blockers.push('Üres a levél szövege.');
  else {
    const ph = incompleteParts(d.body);
    if (ph.length) blockers.push('Kitöltetlen sablonrész maradt a szövegben: ' + ph.join(', '));
  }

  const reasons: IndividualReason[] = [];
  const known = new Set(t.participants.map(normEmail));
  if ([...to, ...ownCc].some((x) => !known.has(x))) reasons.push('ismeretlen_cimzett');   // Márk másolata nem „ismeretlen címzett”
  if (!(await freshDraft(d, { ...t, last_message_id: await lastRealMessage(t.id, cfg.fromAddress) }))) reasons.push('frissult_szal');
  if (d.risk_flags.length) reasons.push('kockazat');
  if (d.source === 'kezi') reasons.push('kezi_tervezet');
  const optedOut = await optedOutAmong([...to, ...ownCc]);
  if (optedOut.length) reasons.push('leiratkozott');
  const x = (await q1<{ conflict: boolean; rewrite: boolean }>(`SELECT ${DECISION_CONFLICT_SQL} AS conflict, ${REWRITE_OPEN_SQL} AS rewrite FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE d.id = $1`, [draftId]))!;
  if (x.conflict) reasons.push('dontes_utkozik');
  if (x.rewrite) reasons.push('atiras_var');

  return {
    draftId: d.id, threadId: t.id, version: d.version, expectedLastMessageId: t.last_message_id ?? '',
    from: normEmail(cfg.fromAddress), to, cc, bcc, subject: d.subject, body: d.body,
    problems, blockers, individualReasons: reasons, riskFlags: d.risk_flags,
    markCopy: !mark ? null : markListed ? 'cimzett' : cfg.copyMode,
    optedOut,
  };
}

// ---------------------------------------------------------------------------------------------
// Jóváhagyás + küldés
// ---------------------------------------------------------------------------------------------
export type SendOutcome = {
  draftId: string;
  ok: boolean;
  status: 'elkuldve' | 'sikertelen' | 'ellenorzes_alatt' | 'elutasitva' | 'mar_jovahagyva';
  code?: string;
  message: string;
  jobId?: string;
};

export class SendRejected extends Error { constructor(public code: string, msg: string) { super(msg); } }

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * Rögzített jóváhagyás + küldés. A jóváhagyás a tervezet verziójához, a tényleges címzettekhez és a szál
 * aktuális utolsó leveléhez kötött. Dupla koppintás: ugyanaz az idempotencia-kulcs ugyanazt az eredményt adja.
 * Párhuzamos jóváhagyás: (draft_id, draft_version) egyedi → csak egy küldés jöhet létre.
 */
export async function approveAndSend(args: {
  userId: string; draftId: string; version: number; expectedLastMessageId: string; idempotencyKey: string;
  batchId?: string; mode: 'egyedi' | 'koteg';
  /** A leiratkozott címzettek, akiknek a felhasználó tudatosan mégis küld (egyedi nézetből). */
  optOutAck?: string[];
  /** 5.3 AUTO küldés: a kategória, amelyet az admin önállóra kapcsolt (a jóváhagyó ilyenkor a bekapcsoló admin). */
  auto?: string;
}): Promise<SendOutcome> {
  const { userId, draftId } = args;
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(args.idempotencyKey)) return { draftId, ok: false, status: 'elutasitva', code: 'BAD_KEY', message: 'Hibás kérésazonosító.' };

  // 1) Ugyanazzal a kulccsal már jóváhagyták? (dupla koppintás / újraküldött kérés)
  const prior = await jobByKey(args.idempotencyKey);
  if (prior) return { draftId, ok: prior.status === 'elkuldve', status: prior.status === 'elkuldve' ? 'elkuldve' : 'mar_jovahagyva', jobId: prior.id, message: 'Ezt a jóváhagyást már rögzítettük – nem küldjük el újra.' };

  // 20. vészleállítás: jóváhagyás sem rögzül, ha a levélküldés le van állítva
  if (await emailStopped()) return { draftId, ok: false, status: 'elutasitva', code: 'STOPPED', message: EMAIL_STOP_MESSAGE };

  const pv = await preview(draftId);
  if (!pv) return { draftId, ok: false, status: 'elutasitva', code: 'NOT_FOUND', message: 'A tervezet nem található.' };
  if (pv.problems.length) return { draftId, ok: false, status: 'elutasitva', code: 'CONFIG', message: pv.problems.map((p) => p.message).join(' ') };
  if (pv.blockers.length) return { draftId, ok: false, status: 'elutasitva', code: 'BLOCKED', message: pv.blockers.join(' ') };
  if (args.mode === 'koteg' && pv.individualReasons.length)
    return { draftId, ok: false, status: 'elutasitva', code: 'INDIVIDUAL_REQUIRED', message: 'Külön, megnyitott levélnézetből hagyható jóvá: ' + pv.individualReasons.map((r) => INDIVIDUAL_LABEL[r]).join('; ') };
  const ack = new Set((args.optOutAck ?? []).map(normEmail));
  if (pv.optedOut.length && (args.mode !== 'egyedi' || pv.optedOut.some((a) => !ack.has(a))))
    return { draftId, ok: false, status: 'elutasitva', code: 'OPTED_OUT', message: `Leiratkozott címzett: ${pv.optedOut.join(', ')}. Csak a megnyitott levélnézetből, külön megerősítéssel küldhető (pl. ha ő írt nekünk kérdést).` };
  if (pv.individualReasons.includes('frissult_szal'))
    return { draftId, ok: false, status: 'elutasitva', code: 'THREAD_UPDATED', message: 'A szálba időközben új levél érkezett. Olvasd el, és frissítsd a tervezetet a küldés előtt.' };

  // Dani 2026-12-27: ember küldi → eltesszük, miért nem ment ki magától (csak kimutatáshoz; a küldésről nem dönt)
  const blockReasons = args.auto ? null : await (await import('./autonomy')).blockReasonsAtApproval(draftId);
  let jobId: string;
  try {
    jobId = await tx(async (c) => {
      const d = (await c.query<DraftRow>('SELECT * FROM drafts WHERE id = $1 FOR UPDATE', [draftId])).rows[0];
      const t = (await c.query<ThreadRow>('SELECT * FROM mail_threads WHERE id = $1 FOR UPDATE', [d.thread_id])).rows[0];
      if (d.status !== 'aktiv') throw new SendRejected('DRAFT_INACTIVE', 'A tervezet már nem aktuális.');
      if (d.version !== args.version) throw new SendRejected('VERSION_CONFLICT', 'A tervezet közben módosult. Nézd át az új változatot, és hagyd jóvá újra.');
      const real = await lastRealMessage(t.id, pv.from, c);
      // a megnyitás óta csak belső továbbítás kerülhetett bele (a „friss” feltétel az utolsó érdemi levélre így is teljesül) – bármi más: új levél
      const moved = t.last_message_id !== args.expectedLastMessageId && (!args.expectedLastMessageId || !(await onlyInternalSince(t.id, args.expectedLastMessageId, pv.from, c)));
      if (moved || !(await freshDraft(d, { ...t, last_message_id: real }, c)))
        throw new SendRejected('THREAD_UPDATED', 'A szálba időközben új levél érkezett. Olvasd el, és frissítsd a tervezetet a küldés előtt.');
      const pending = await c.query(`SELECT 1 FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id
                                     WHERE a.draft_id = $1 AND j.status IN ('sorban', 'kuldes_alatt', 'ellenorzes_alatt')`, [draftId]);
      if (pending.rowCount) throw new SendRejected('PENDING_SEND', 'Ennek a levélnek egy korábbi küldése még ellenőrzés alatt áll. Előbb ellenőrizd vissza.');
      // QA 2026-12-18: önálló küldésnél a zár alatt újra ellenőrizzük, hogy a worker kiolvasása óta semmi nem változott (témát kikapcsolták /
      // próbaüzemre tették, a chat törölte a témát, ember átírta, elrejtette, „nem kell válasz”, spam-gyanú, nyitott „Mit változtassak?”)
      if (args.auto) {
        const cat = (await c.query<{ ok: boolean }>(`SELECT (mode = 'auto' AND NOT dry_run) AS ok FROM autonomy_categories WHERE key = $1`, [args.auto])).rows[0];
        const still = (await c.query(`SELECT 1 FROM mail_threads x WHERE x.id = $1 AND x.hidden_at IS NULL AND x.category = 'normal' AND NOT coalesce(x.no_reply_suggested, false)
            AND NOT (x.spam_verdict IS NOT NULL AND x.spam_decided IS NULL) AND NOT EXISTS (SELECT 1 FROM coach_requests r WHERE r.thread_id = x.id AND r.status = 'var')`, [t.id])).rowCount;
        if (!cat?.ok || (d as DraftRow & { auto_category?: string | null }).auto_category !== args.auto || d.edited || d.source === 'kezi' || !still)
          throw new SendRejected('AUTO_CHANGED', 'Az önálló küldés feltételei közben megváltoztak – nem küldjük el magától.');
        const now = await (await import('./autonomy')).autoBlockNow(draftId);
        if (now.length) throw new SendRejected('AUTO_CHANGED', `Az önálló küldés feltételei közben megváltoztak (${now.join(', ')}) – nem küldjük el magától.`);
      }

      const queueSeconds = Math.max(0, Math.round((Date.now() - new Date(d.ready_at).getTime()) / 1000));
      const a = await c.query<{ id: string }>(
        `INSERT INTO send_approvals (draft_id, draft_version, thread_id, thread_last_message_id, from_addr, to_addrs, cc_addrs, bcc_addrs, subject, body_sha256,
           approved_by, idempotency_key, batch_id, draft_edited, queue_seconds, optout_ack, auto_category, block_reasons, human_reason)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
        [draftId, d.version, t.id, t.last_message_id, pv.from, pv.to, pv.cc, pv.bcc, d.subject, sha256(d.body), userId, args.idempotencyKey, args.batchId ?? null, d.edited, queueSeconds, pv.optedOut, args.auto ?? null, blockReasons, args.auto ? null : humanReasonOf(t)],
      );
      // 5.3 mérés: ember hagyta jóvá egy besorolt tervezetet → ellenőrzött eset (kézi módosítás nélkül „jó”, különben „módosított”)
      if (!args.auto) await c.query(`INSERT INTO autonomy_cases (category, source, verdict, thread_id, ref_id, decided_by)
          SELECT cat, 'eles', CASE WHEN $3 THEN 'modositott' ELSE 'jo' END, $4, $5, $6
            FROM (SELECT coalesce($1::text, CASE WHEN $2 = 'utankovetes' THEN 'utankovetes' END) AS cat) x WHERE cat IS NOT NULL
          ON CONFLICT (source, ref_id) DO NOTHING`,
        [(d as DraftRow & { auto_category?: string | null }).auto_category ?? null, d.source, d.edited, t.id, a.rows[0].id, userId]);
      const marker = 'ad' + randomBytes(10).toString('hex');
      const j = await c.query<{ id: string }>(`INSERT INTO send_jobs (approval_id, marker) VALUES ($1, $2) RETURNING id`, [a.rows[0].id, marker]);
      await audit({ userId, action: args.auto ? 'auto_send_approved' : 'send_approved', entityType: 'draft', entityId: draftId,
        details: { version: d.version, mode: args.mode, ...(args.auto ? { autoCategory: args.auto } : {}), to: pv.to, cc: pv.cc, bcc: pv.bcc, from: pv.from, approvalId: a.rows[0].id, batchId: args.batchId ?? null,
          ...(pv.optedOut.length ? { optOutAck: pv.optedOut } : {}) } }, c);
      return j.rows[0].id;
    });
  } catch (e) {
    if (e instanceof SendRejected) return { draftId, ok: false, status: 'elutasitva', code: e.code, message: e.message };
    const pg = e as { code?: string; constraint?: string };
    if (pg.code === '23505') {
      // párhuzamos jóváhagyás ugyanarra a verzióra, vagy ugyanaz a kulcs
      const again = await jobByKey(args.idempotencyKey);
      const existing = again ?? (await q1<{ id: string; status: string }>(
        `SELECT j.id, j.status FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.draft_id = $1 AND a.draft_version = $2`, [draftId, args.version]));
      if (existing?.status === 'sikertelen')
        return { draftId, ok: false, status: 'sikertelen', code: 'FAILED_RETRY', jobId: existing.id, message: 'Ennek a változatnak a küldése korábban nem sikerült (nem ment el). A levél „Küldések” részén az „Újrapróbálás” gombbal küldheted el.' };
      return { draftId, ok: false, status: 'mar_jovahagyva', code: 'ALREADY_APPROVED', jobId: existing?.id, message: 'Ezt a tervezetet már jóváhagyták – nem küldjük el kétszer.' };
    }
    throw e;
  }
  return executeJob(jobId, userId);
}

/** A Claude indoklása, miért kellett embernek döntenie – csak ha a mostani bejövő levélre szólt (Dani 2026-12-27; Önállóság oldal). */
function humanReasonOf(t: ThreadRow & { ai_proposal?: { humanReason?: string; messageId?: string | null } | null }): string | null {
  const p = t.ai_proposal;
  return p && p.messageId === t.last_inbound_id && p.humanReason?.trim() ? p.humanReason.trim() : null;
}

async function jobByKey(key: string) {
  return q1<{ id: string; status: string }>(
    `SELECT j.id, j.status FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE a.idempotency_key = $1`, [key]);
}

type JobFull = { id: string; marker: string; status: string; attempts: number; approval_id: string; draft_id: string; thread_id: string;
  from_addr: string; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; subject: string; body_sha256: string; thread_last_message_id: string };

async function loadJob(jobId: string) {
  return q1<JobFull>(`SELECT j.id, j.marker, j.status, j.attempts, j.approval_id, a.draft_id, a.thread_id, a.from_addr, a.to_addrs, a.cc_addrs, a.bcc_addrs,
                             a.subject, a.body_sha256, a.thread_last_message_id
                      FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id WHERE j.id = $1`, [jobId]);
}

/** A küldés végrehajtása. Az állapotváltás atomi, így egy feladatot egyszerre csak egy folyamat küldhet. */
async function executeJob(jobId: string, userId: string): Promise<SendOutcome> {
  const claimed = await q<{ id: string }>(
    `UPDATE send_jobs SET status = 'kuldes_alatt', attempts = attempts + 1, updated_at = now() WHERE id = $1 AND status IN ('sorban', 'sikertelen') RETURNING id`, [jobId]);
  const job = await loadJob(jobId);
  if (!job) return { draftId: '', ok: false, status: 'elutasitva', code: 'NOT_FOUND', message: 'A küldési feladat nem található.' };
  if (!claimed.length) return { draftId: job.draft_id, ok: job.status === 'elkuldve', status: job.status === 'elkuldve' ? 'elkuldve' : 'mar_jovahagyva', jobId, message: 'A küldés már folyamatban van vagy megtörtént.' };

  const d = await q1<DraftRow>('SELECT * FROM drafts WHERE id = $1', [job.draft_id]);
  const replyTo = await q1<MessageRow>('SELECT * FROM mail_messages WHERE id = $1', [d!.reply_to_message_id]);
  const thread = await q1<ThreadRow & { provider_thread_id: string }>('SELECT * FROM mail_threads WHERE id = $1', [job.thread_id]);
  if (sha256(d!.body) !== job.body_sha256) {
    await q(`UPDATE send_jobs SET status = 'sikertelen', last_error = $2, updated_at = now() WHERE id = $1`, [jobId, 'A jóváhagyott szöveg megváltozott.']);
    return { draftId: job.draft_id, ok: false, status: 'sikertelen', jobId, message: 'A jóváhagyott szöveg közben megváltozott – nem küldtük el.' };
  }
  try {
    const r = await mailProvider().send({
      providerThreadId: thread!.provider_thread_id,
      inReplyTo: { providerMessageId: replyTo!.provider_message_id, rfc822MessageId: replyTo!.rfc822_message_id },
      from: job.from_addr, to: job.to_addrs, cc: job.cc_addrs, bcc: job.bcc_addrs, subject: job.subject, body: d!.body, marker: job.marker,
    });
    // innentől a levél KIMENT: ha csak a rögzítése akad el (pl. megszakadt adatbázis-kapcsolat), az nem „sikertelen küldés” – különben az újrapróbálás
    // másodszor is elküldené (2026-12-28). Egy azonnali újabb próba, utána „ellenőrzés alatt”, amit a küldési sor az elküldött levelek között visszaellenőriz.
    try { await markSent(job, r.providerMessageId, userId, d!.body); } catch (first) {
      console.error('elküldött levél rögzítése elsőre nem sikerült:', (first as Error).message);
      await new Promise((ok) => setTimeout(ok, 300));
      try { await markSent(job, r.providerMessageId, userId, d!.body); } catch (e) {
        throw new ProviderTimeoutError(`A levél elment, de a rögzítése nem sikerült: ${(e as Error).message}`);
      }
    }
    return { draftId: job.draft_id, ok: true, status: 'elkuldve', jobId, message: 'Elküldve.' };
  } catch (e) {
    // név alapján (a Next.js bundle-ben az osztályazonosság chunkonként eltérhet)
    const err = e as Error;
    if (e instanceof ProviderTimeoutError || err?.name === 'ProviderTimeoutError') {
      await q(`UPDATE send_jobs SET status = 'ellenorzes_alatt', last_error = $2, updated_at = now() WHERE id = $1`, [jobId, err.message]);
      await audit({ userId, action: 'send_uncertain', entityType: 'send_job', entityId: jobId, details: { error: err.message } });
      return { draftId: job.draft_id, ok: false, status: 'ellenorzes_alatt', jobId, message: 'A szolgáltató nem válaszolt időben. Ellenőrzés alatt – újraküldés előtt visszaellenőrizzük az elküldött levelek között.' };
    }
    const msg = (e as Error).message;
    await q(`UPDATE send_jobs SET status = 'sikertelen', last_error = $2, updated_at = now() WHERE id = $1`, [jobId, msg]);
    await audit({ userId, action: 'send_failed', entityType: 'send_job', entityId: jobId, details: { error: msg } });
    return { draftId: job.draft_id, ok: false, status: 'sikertelen', jobId, message: 'Sikertelen küldés: ' + msg };
  }
}

/** sentAt: visszaellenőrzésnél a tényleges küldési idő – különben a közben jött partnerlevél a miénk elé kerülne, mintha arra válaszoltunk volna. */
async function markSent(job: JobFull, providerMessageId: string, userId: string, body: string, sentAt?: Date) {
  const newer = await tx(async (c) => {
    await c.query(`UPDATE send_jobs SET status = 'elkuldve', provider_message_id = $2, last_error = NULL, updated_at = now() WHERE id = $1`, [job.id, providerMessageId]);
    await c.query(`UPDATE drafts SET status = 'elkuldve', updated_at = now() WHERE id = $1`, [job.draft_id]);
    const m = await c.query<{ id: string }>(
      `INSERT INTO mail_messages (thread_id, provider_message_id, rfc822_message_id, direction, from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, body_text, sent_at)
       VALUES ($1,$2,$3,'out',$4,'Arctavia',$5,$6,$7,$8,$9, coalesce($10::timestamptz, now())) ON CONFLICT (thread_id, provider_message_id) DO NOTHING RETURNING id`,
      [job.thread_id, providerMessageId, `<${job.marker}@arctavia-desk>`, job.from_addr, job.to_addrs, job.cc_addrs, job.bcc_addrs, job.subject, body, sentAt ?? null]);
    await c.query('SELECT 1 FROM mail_threads WHERE id = $1 FOR UPDATE', [job.thread_id]);
    if (m.rows[0]) await recomputeThread(c, job.thread_id);
    // 2026-12-28 (működési átnézés): ha a jóváhagyás óta új levél jött a partnertől, arra ez még nem válasz – a levelezés nyitva és olvasatlan marad
    const newer = !!(await c.query(`SELECT 1 FROM mail_messages m JOIN send_approvals a ON a.id = $2 WHERE m.thread_id = $1 AND m.direction = 'in' AND m.created_at > a.approved_at LIMIT 1`, [job.thread_id, job.approval_id])).rowCount;
    if (!newer) await c.query(`UPDATE mail_threads SET state = 'megvalaszolva', updated_at = now() WHERE id = $1`, [job.thread_id]);
    await audit({ userId, action: 'send_succeeded', entityType: 'send_job', entityId: job.id, details: { providerMessageId, to: job.to_addrs, cc: job.cc_addrs, bcc: job.bcc_addrs } }, c);
    return newer;
  });
  // sikeres küldés után az eredeti levél olvasott – itt és a postafiókban is
  if (!newer) await markThreadRead(job.thread_id).catch(() => {});
}

/** Bizonytalan küldés visszaellenőrzése az elküldött levelek között (újrapróbálás előtt kötelező). */
export async function reconcileJob(jobId: string, userId: string): Promise<SendOutcome> {
  const job = await loadJob(jobId);
  if (!job) return { draftId: '', ok: false, status: 'elutasitva', code: 'NOT_FOUND', message: 'Nincs ilyen küldés.' };
  if (job.status === 'elkuldve') return { draftId: job.draft_id, ok: true, status: 'elkuldve', jobId, message: 'Már elküldöttként rögzítve.' };
  if (job.status !== 'ellenorzes_alatt') return { draftId: job.draft_id, ok: false, status: job.status as SendOutcome['status'], jobId, message: 'Ez a küldés nem ellenőrzés alatt áll.' };
  const found = await mailProvider().findSentByMarker(job.marker, { to: job.to_addrs, subject: job.subject });
  if (found) {
    const d = await q1<DraftRow>('SELECT body FROM drafts WHERE id = $1', [job.draft_id]);
    const at = found.sentAt ?? (await q1<{ at: Date }>(`SELECT approved_at AS at FROM send_approvals WHERE id = $1`, [job.approval_id]))?.at;
    await markSent(job, found.providerMessageId, userId, d?.body ?? '', at ? new Date(at) : undefined);
    await audit({ userId, action: 'send_reconciled', entityType: 'send_job', entityId: jobId, details: { found: true } });
    return { draftId: job.draft_id, ok: true, status: 'elkuldve', jobId, message: 'Visszaellenőrizve: a levél elment. Nem küldjük újra.' };
  }
  await q(`UPDATE send_jobs SET status = 'sikertelen', last_error = 'Visszaellenőrizve: nem található az elküldött levelek között.', updated_at = now() WHERE id = $1`, [jobId]);
  await audit({ userId, action: 'send_reconciled', entityType: 'send_job', entityId: jobId, details: { found: false } });
  return { draftId: job.draft_id, ok: false, status: 'sikertelen', jobId, message: 'Visszaellenőrizve: a levél nem ment el. Újrapróbálható.' };
}

/** Újrapróbálás friss felhasználói jóváhagyással – csak visszaellenőrzött, biztosan sikertelen küldésre, változatlan szálban. */
export async function retryJob(jobId: string, userId: string): Promise<SendOutcome> {
  const job = await loadJob(jobId);
  if (!job) return { draftId: '', ok: false, status: 'elutasitva', code: 'NOT_FOUND', message: 'Nincs ilyen küldés.' };
  if (job.status === 'ellenorzes_alatt') return { draftId: job.draft_id, ok: false, status: 'ellenorzes_alatt', jobId, message: 'Előbb ellenőrizd vissza, hogy elment-e.' };
  if (job.status !== 'sikertelen') return { draftId: job.draft_id, ok: job.status === 'elkuldve', status: job.status === 'elkuldve' ? 'elkuldve' : 'mar_jovahagyva', jobId, message: 'Nincs mit újrapróbálni.' };
  const t = await q1<ThreadRow>('SELECT * FROM mail_threads WHERE id = $1', [job.thread_id]);
  if (t?.last_message_id !== job.thread_last_message_id && !(t && job.thread_last_message_id && await onlyInternalSince(t.id, job.thread_last_message_id, job.from_addr))) return { draftId: job.draft_id, ok: false, status: 'elutasitva', code: 'THREAD_UPDATED', message: 'A szálba közben új levél érkezett – új jóváhagyás szükséges.' };
  // 2026-12-20 (átnézés): az újrapróbálás csak a még érvényes, ugyanarra a verzióra szóló jóváhagyással mehet – különben kétszer menne ki
  // (egy újabb jóváhagyás közben elküldte), vagy egy elvetett / elavult / átírt tervezet régi címzettjeinek
  const chk = await q1<{ status: string; version: number; draft_version: number; optout_ack: string[] | null; other: boolean }>(
    `SELECT d.status, d.version, a.draft_version, a.optout_ack,
            EXISTS (SELECT 1 FROM send_jobs j2 JOIN send_approvals a2 ON a2.id = j2.approval_id WHERE a2.draft_id = d.id AND j2.id <> $1
                     AND j2.status IN ('sorban', 'kuldes_alatt', 'ellenorzes_alatt', 'elkuldve')) AS other
       FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts d ON d.id = a.draft_id WHERE j.id = $1`, [jobId]);
  if (!chk || chk.status !== 'aktiv' || chk.version !== chk.draft_version)
    return { draftId: job.draft_id, ok: false, status: 'elutasitva', code: 'DRAFT_CHANGED', message: 'A tervezet azóta megváltozott, elvetették vagy elavult – az újrapróbálás helyett hagyd jóvá az aktuális változatot.' };
  if (chk.other) return { draftId: job.draft_id, ok: false, status: 'elutasitva', code: 'PENDING_SEND', message: 'Ennek a levélnek egy újabb küldése folyamatban van vagy már elment – nem küldjük el kétszer.' };
  const ack = new Set((chk.optout_ack ?? []).map(normEmail));
  const optedOut = (await optedOutAmong([...job.to_addrs, ...job.cc_addrs])).filter((a) => !ack.has(normEmail(a)));
  if (optedOut.length) return { draftId: job.draft_id, ok: false, status: 'elutasitva', code: 'OPTED_OUT', message: `Közben leiratkozott: ${optedOut.join(', ')}. Nyisd meg a levelet, és ott döntsd el.` };
  await audit({ userId, action: 'send_retry', entityType: 'send_job', entityId: jobId });
  return executeJob(jobId, userId);
}

// ---------------------------------------------------------------------------------------------
// OK mindegyik (kötegelt jóváhagyás)
// ---------------------------------------------------------------------------------------------
export type BatchItem = Preview & { eligible: boolean; reasonText: string };

export async function batchPrepare(draftIds: string[]): Promise<BatchItem[]> {
  const out: BatchItem[] = [];
  const { fromAddress } = await getSendConfig();
  const canSend = isValidEmail(fromAddress) ? await canSendForPreview(fromAddress) : false;   // egyszer, nem levelenként
  for (const id of draftIds.slice(0, 50)) {
    const p = await preview(id, { canSend });
    if (!p) continue;
    const reasons = [
      ...p.problems.map((x) => x.message),
      ...p.blockers,
      ...p.individualReasons.map((r) => INDIVIDUAL_LABEL[r]),
    ];
    out.push({ ...p, eligible: reasons.length === 0, reasonText: reasons.join('; ') });
  }
  return out;
}

export async function batchApprove(args: {
  userId: string; batchKey: string; items: { draftId: string; version: number; expectedLastMessageId: string }[];
}): Promise<{ batchId: string; results: SendOutcome[] }> {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(args.batchKey)) throw new SendRejected('BAD_KEY', 'Hibás kötegazonosító.');
  const b = await q<{ id: string }>(
    `INSERT INTO send_batches (created_by, batch_key) VALUES ($1, $2) ON CONFLICT (batch_key) DO UPDATE SET batch_key = EXCLUDED.batch_key RETURNING id`,
    [args.userId, args.batchKey]);
  const batchId = b[0].id;
  await audit({ userId: args.userId, action: 'batch_approved', entityType: 'send_batch', entityId: batchId, details: { count: args.items.length, drafts: args.items.map((i) => i.draftId) } });
  const results: SendOutcome[] = [];
  for (const it of args.items) {
    try {
      results.push(await approveAndSend({ userId: args.userId, draftId: it.draftId, version: it.version, expectedLastMessageId: it.expectedLastMessageId,
        idempotencyKey: `${args.batchKey}_${it.draftId.replace(/-/g, '')}`, batchId, mode: 'koteg' }));
    } catch (e) {
      results.push({ draftId: it.draftId, ok: false, status: 'sikertelen', message: (e as Error).message });
    }
  }
  return { batchId, results };
}

// ---------------------------------------------------------------------------------------------
// Mérőszámok
// ---------------------------------------------------------------------------------------------
export async function metrics(days = 30) {
  const r = await q1<{ approvals: string; unedited: string; avg_queue: string | null; median_queue: string | null }>(`
    SELECT count(*) AS approvals,
           count(*) FILTER (WHERE NOT draft_edited) AS unedited,
           avg(queue_seconds) AS avg_queue,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY queue_seconds) AS median_queue
    FROM send_approvals WHERE approved_at > now() - ($1 || ' days')::interval`, [String(days)]);
  const stuck = await q1<{ waiting: string; jobs: string; snoozed: string }>(`
    SELECT
      (SELECT count(*) FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id
        WHERE t.state = 'valaszra_var' AND t.category = 'normal' AND m.sent_at < now() - interval '3 days') AS waiting,
      (SELECT count(*) FROM send_jobs WHERE status IN ('ellenorzes_alatt', 'sikertelen')) AS jobs,
      (SELECT count(*) FROM mail_threads WHERE state = 'kesobbre' AND snooze_until <= now()) AS snoozed`);
  const approvals = Number(r?.approvals ?? 0);
  return {
    days,
    approvals,
    uneditedRatio: approvals ? Number(r!.unedited) / approvals : null,
    avgQueueSeconds: r?.avg_queue ? Number(r.avg_queue) : null,
    medianQueueSeconds: r?.median_queue ? Number(r.median_queue) : null,
    stuck: { waitingOver3Days: Number(stuck?.waiting ?? 0), sendProblems: Number(stuck?.jobs ?? 0), overdueSnoozed: Number(stuck?.snoozed ?? 0) },
  };
}

/**
 * QA 2026-12-18: beragadt küldések rendezése (worker). Ha a folyamat a küldés közben újraindult (pl. élesítés), a feladat „küldés alatt”
 * maradhatott – ezt sem újrapróbálni, sem visszaellenőrizni nem lehetett, és a tervezet örökre zárolva maradt. Most:
 *  1) a 15 percnél régebben „küldés alatt” álló feladat „ellenőrzés alatt” lesz;
 *  2) az 5 percnél régebben „ellenőrzés alatt” álló feladatot a postafiók elküldött levelei között visszaellenőrizzük (a jóváhagyó nevében):
 *     megvan → elküldöttnek rögzítjük; nincs meg → „sikertelen” (újraküldés csak friss emberi jóváhagyással).
 * Levelet NEM küld.
 */
export async function recoverStuckJobs(limit = 5): Promise<{ moved: number; reconciled: number; notStarted: number; resumed: number }> {
  // 2026-12-20: a jóváhagyás után (még a küldés megkezdése előtt) megszakadt feladat „sorban” maradt, és örökre zárolta a tervezetet.
  // „Sorban” állapotban a szolgáltató még biztosan nem kapta meg a levelet (a küldés előtt „küldés alatt”-ra vált).
  // Dani 2026-12-20: „Ha nem ment el, küldje, próbálja meg újra” → egyszer újrapróbáljuk UGYANAZT a jóváhagyott levelet, ha semmi nem változott
  // (a tervezet ugyanaz a verzió, a levelezésbe nem jött új levél, 24 órán belüli jóváhagyás, nincs vészleállítás, önálló küldésnél a téma még élesben).
  // Ha bármi változott: „sikertelen” – újraküldés csak friss emberi jóváhagyással.
  const stuck = await q<{ id: string; approved_by: string; ok: boolean }>(`SELECT j.id, a.approved_by,
       (d.status = 'aktiv' AND d.version = a.draft_version AND t.last_message_id IS NOT DISTINCT FROM a.thread_last_message_id AND j.created_at > now() - interval '24 hours'
        -- 2026-12-28: közben leiratkozott címzettnek magától nem megy ki (kivéve, akit a jóváhagyó tudatosan vállalt)
        AND NOT EXISTS (SELECT 1 FROM unnest(a.to_addrs || a.cc_addrs) x JOIN contact_optouts o ON o.status = 'aktiv' AND (o.pattern = lower(x) OR o.pattern = '@' || split_part(lower(x), '@', 2))
                         WHERE NOT lower(x) = ANY(coalesce(a.optout_ack, '{}')))
        AND (a.auto_category IS NULL OR EXISTS (SELECT 1 FROM autonomy_categories c WHERE c.key = a.auto_category AND c.mode = 'auto' AND NOT c.dry_run))) AS ok
     FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id JOIN drafts d ON d.id = a.draft_id JOIN mail_threads t ON t.id = a.thread_id
     WHERE j.status = 'sorban' AND j.updated_at < now() - interval '15 minutes' ORDER BY j.updated_at LIMIT $1`, [limit]);
  const stopped = stuck.length ? await emailStopped() : false;
  let notStarted = 0, resumed = 0;
  for (const j of stuck) {
    if (j.ok && !stopped) {
      await audit({ action: 'send_resumed', entityType: 'send_job', entityId: j.id, details: { reason: 'a küldés el sem indult – ugyanaz a jóváhagyott levél, újrapróbálva' } });
      await executeJob(j.id, j.approved_by);   // a jóváhagyott szöveg ellenőrzése (hash) és a kimenet rögzítése ugyanaz, mint az első próbánál
      resumed++;
      continue;
    }
    const r = await q(`UPDATE send_jobs SET status = 'sikertelen', last_error = $2, updated_at = now() WHERE id = $1 AND status = 'sorban' RETURNING id`,
      [j.id, stopped ? 'A küldés el sem indult, és a levélküldés vészleállítva – nem ment el, újrapróbálható.'
        : 'A küldés el sem indult, és közben változott a levelezés vagy a tervezet – nem ment el, újra jóvá kell hagyni.']);
    if (r.length) { notStarted++; await audit({ action: 'send_not_started', entityType: 'send_job', entityId: j.id }); }
  }
  const moved = await q(`UPDATE send_jobs SET status = 'ellenorzes_alatt', last_error = 'A küldés közben megszakadt (pl. újraindulás) – visszaellenőrizzük.', updated_at = now()
     WHERE status = 'kuldes_alatt' AND updated_at < now() - interval '15 minutes' RETURNING id`);
  const due = await q<{ id: string; approved_by: string }>(`SELECT j.id, a.approved_by FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id
     WHERE j.status = 'ellenorzes_alatt' AND j.updated_at < now() - interval '5 minutes' AND j.created_at > now() - interval '2 days' ORDER BY j.updated_at LIMIT $1`, [limit]);
  let reconciled = 0;
  for (const j of due) {
    try { await reconcileJob(j.id, j.approved_by); reconciled++; } catch { /* a postafiók épp nem elérhető – a következő körben újra */ }
  }
  return { moved: moved.length, reconciled, notStarted, resumed };
}
