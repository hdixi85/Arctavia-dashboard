import { AUTO_BLOCK_LABEL, type AutoBlock } from './autonomy';
import { CAT_LABEL, CATEGORIES, type Category } from './autonomy-categories';
import type { AutoShare, HumanReason, PeriodKey, Share, ShareRow, Tally } from './auto-share-types';
import { q } from './db';
import { BLOCK_SHORT } from './decisions';
import { isInternalOut } from './internal-out';
import { getSendConfig } from './settings';

/**
 * Mennyire automatikus a levelezés? (Dani 2026-12-27: „1 levelbol mennyi automatikus 2. Levelbol 3. Bol stb”). Csak kimutatás: a küldés szabályán nem változtat.
 *  - Számít: az appból a partnernek kiment levél. Magától = az önálló küldés vitte ki; jóváhagyva = ember küldte (ebből átírva: a szövegét is módosította).
 *  - Hányadik levelünk: a levelezés összes nem belső levelünk közti sorszáma (a Gmailből küldött is foglal sorszámot, de a százalékba nem számít).
 *  - Emlékeztető = előtte is a mi levelünk volt az utolsó; különben válasz.
 *  - Külön sorban, a százalékon kívül: megkeresés (még nem írt nekünk a partner), az appon kívül küldött, belső továbbítás, próbaüzem.
 */
type Row = { thread_id: string; provider_message_id: string; direction: 'in' | 'out'; from_addr: string; to_addrs: string[]; cc_addrs: string[]; bcc_addrs: string[]; sent_at: string;
  approval_id: string | null; auto_category: string | null; draft_edited: boolean | null; draft_category: string | null; block_reasons: string[] | null; outreach: boolean };
type Letter = { at: number; ordinal: number; reminder: boolean; auto: boolean; edited: boolean; category: string | null; reasons: string[] | null };
type Other = { at: number; kind: 'outreach' | 'outside' | 'internal' };

const DAY = 86_400_000;
const LAST = 6;                                                        // a táblázatban a 6. levéltől egy sor
const ORD = Array.from({ length: LAST }, (_, i) => ({ key: String(i + 1), label: i + 1 === LAST ? `${LAST}. és utána` : `${i + 1}. levelünk` }));
const KIND = [{ key: 'valasz', label: 'Válasz' }, { key: 'emlekezteto', label: 'Emlékeztető' }];
const NO_CAT = 'nincs';

/** Az ok rövid neve. A várakozás itt mást jelent, mint a Ma oldalon: magától is kiment volna, csak ember előbb elküldte. */
const reasonLabel = (code: string) => (code === 'varakozas' ? 'Magától is kiment volna, előbb elküldtétek'
  : code in AUTO_BLOCK_LABEL ? BLOCK_SHORT[code as AutoBlock] : code);

export async function autoShare(now = new Date()): Promise<AutoShare> {
  const [rows, dry, since, cfg] = await Promise.all([
    q<Row>(`SELECT m.thread_id, m.provider_message_id, m.direction, m.from_addr, m.to_addrs, m.cc_addrs, m.bcc_addrs, m.sent_at,
                   a.id AS approval_id, a.auto_category, a.draft_edited, d.auto_category AS draft_category, a.block_reasons,
                   (m.direction = 'out' AND (EXISTS (SELECT 1 FROM outreach_drafts o WHERE o.provider_message_id = m.provider_message_id)
                                          OR EXISTS (SELECT 1 FROM dev_outreach o WHERE o.provider_message_id = m.provider_message_id))) AS outreach
              FROM mail_messages m
              LEFT JOIN send_jobs j ON m.direction = 'out' AND j.provider_message_id = m.provider_message_id
              LEFT JOIN send_approvals a ON a.id = j.approval_id AND a.thread_id = m.thread_id
              LEFT JOIN drafts d ON d.id = a.draft_id
             WHERE m.thread_id IN (SELECT o.thread_id FROM mail_messages o WHERE o.direction = 'out')
             ORDER BY m.thread_id, m.sent_at, m.created_at`),
    q<{ created_at: string }>(`SELECT created_at FROM auto_sends WHERE dry_run`),
    q<{ at: string | null }>(`SELECT min(approved_at) AS at FROM send_approvals WHERE block_reasons IS NOT NULL`),
    getSendConfig(),
  ]);
  const letters: Letter[] = [], others: Other[] = [];
  let thread = '', ordinal = 0, partnerWrote = false, lastWasOurs = false;
  for (const m of rows) {
    if (m.thread_id !== thread) { thread = m.thread_id; ordinal = 0; partnerWrote = false; lastWasOurs = false; }
    if (m.direction === 'in') { partnerWrote = true; lastWasOurs = false; continue; }
    const at = new Date(m.sent_at).getTime();
    if (isInternalOut(m, cfg.fromAddress)) { others.push({ at, kind: 'internal' }); continue; }
    ordinal++;
    const reminder = lastWasOurs;
    lastWasOurs = true;
    if (m.outreach || !partnerWrote) others.push({ at, kind: 'outreach' });
    else if (!m.approval_id) others.push({ at, kind: 'outside' });
    else letters.push({ at, ordinal, reminder, auto: !!m.auto_category, edited: !!m.draft_edited, category: m.auto_category ?? m.draft_category, reasons: m.block_reasons });
  }
  const from = (days: number) => now.getTime() - days * DAY;
  const period = (min: number) => summarize(letters.filter((l) => l.at >= min), others.filter((o) => o.at >= min), dry.filter((d) => new Date(d.created_at).getTime() >= min).length);
  const periods: Record<PeriodKey, Share> = { '7': period(from(7)), '30': period(from(30)), all: period(-Infinity) };
  return {
    firstLetter: letters.length ? new Date(letters.reduce((a, l) => Math.min(a, l.at), Infinity)).toISOString() : null,
    reasonsSince: since[0]?.at ? new Date(since[0].at).toISOString() : null,
    periods,
  };
}

/** A jóváhagyott leveleknél a Claude indoklása, miért kellett ember (2026-12-27 óta mentve). Tárgy és indoklás van benne → csak az oldalra, a végpontba nem. */
export async function humanReasons(limit = 40): Promise<HumanReason[]> {
  return (await q<{ id: string; thread_id: string; subject: string; reason: string; at: string }>(`SELECT a.id, a.thread_id, t.subject, a.human_reason AS reason, a.approved_at AS at
    FROM send_approvals a JOIN mail_threads t ON t.id = a.thread_id JOIN send_jobs j ON j.approval_id = a.id
    WHERE a.auto_category IS NULL AND a.human_reason <> '' AND j.status = 'elkuldve' ORDER BY a.approved_at DESC LIMIT $1`, [limit]))
    .map((r) => ({ id: r.id, threadId: r.thread_id, subject: r.subject, reason: r.reason, at: new Date(r.at).toISOString() }));
}

function tally(ls: Letter[]): Tally {
  const auto = ls.filter((l) => l.auto).length;
  return { total: ls.length, auto, approved: ls.length - auto, edited: ls.filter((l) => !l.auto && l.edited).length };
}

function summarize(ls: Letter[], others: Other[], dryRun: number): Share {
  const group = (defs: { key: string; label: string }[], of: (l: Letter) => string): ShareRow[] =>
    defs.map((d) => ({ ...d, ...tally(ls.filter((l) => of(l) === d.key)) })).filter((r) => r.total);
  const approved = ls.filter((l) => !l.auto);
  const known = approved.filter((l) => l.reasons?.length);
  const counts = new Map<string, number>();
  for (const l of known) for (const c of new Set(l.reasons)) counts.set(c, (counts.get(c) ?? 0) + 1);
  const n = (k: Other['kind']) => others.filter((o) => o.kind === k).length;
  return {
    all: tally(ls),
    byOrdinal: group(ORD, (l) => String(Math.min(l.ordinal, LAST))),
    byKind: group(KIND, (l) => (l.reminder ? 'emlekezteto' : 'valasz')),
    byCategory: group([...CATEGORIES.map((c) => ({ key: c as string, label: CAT_LABEL[c as Category] })), { key: NO_CAT, label: 'Téma nélkül' }], (l) => l.category ?? NO_CAT)
      .sort((a, b) => b.total - a.total),
    reasons: {
      letters: known.length, unknown: approved.filter((l) => l.reasons && !l.reasons.length).length, noData: approved.filter((l) => !l.reasons).length,
      items: [...counts].map(([code, k]) => ({ code, label: reasonLabel(code), n: k })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'hu')),
    },
    other: { outreach: n('outreach'), outside: n('outside'), internal: n('internal'), dryRun },
  };
}
