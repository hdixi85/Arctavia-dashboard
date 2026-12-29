/**
 * Videó-átnézés és tanulás a régi videókból (V1.8 13., 14.1; Dani 2026-12-23) – tiszta szabályok, kliensen és szerveren is.
 * A Claude mér és pontoz szempontonként; az összeget, a döntést és az összehasonlítást mindig az app számolja.
 */
import type { Channel } from './marketing-plan-shared';

export const CRITERIA = [
  { key: 'hook', label: 'Első 2 másodperc', max: 15 },
  { key: 'usp', label: 'Rögtön érthető, mitől más a játék', max: 15 },
  { key: 'vagas', label: 'Vágás és ritmus', max: 15 },
  { key: 'bizonyitek', label: 'Valódi, hihető játékmenet', max: 15 },
  { key: 'olvashato', label: 'Telefonon jól látható', max: 10 },
  { key: 'hang', label: 'Hang, felirat, cím', max: 10 },
  { key: 'erzelem', label: 'Érzelmet vagy beszélgetést vált ki', max: 10 },
  { key: 'platform', label: 'Illik a platformhoz, van felszólítás', max: 10 },
] as const;
export type CriterionKey = (typeof CRITERIA)[number]['key'];
export type Scores = Record<CriterionKey, { points: number; why: string }>;
export const VERDICTS = { mehet: 'Mehet', javitas: 'Javítás után mehet', ne: 'Még ne menjen ki' } as const;
export type Verdict = keyof typeof VERDICTS;
export const GO = 80, FIX = 60;

export const HOOK_TYPES = { akcio: 'Rögtön akció', kerdes: 'Kérdés', felirat: 'Feliratos állítás', humor: 'Humor', meglepetes: 'Meglepetés', beszelo: 'Beszélő ember', logo: 'Logó / főcím', egyeb: 'Egyéb' } as const;
export type HookType = keyof typeof HOOK_TYPES;
export const TAGS = { harc: 'Harc', eszkoz: 'Fegyver- / eszközkezelés', ellenfel: 'Ellenfelek viselkedése', tarsas: 'Közös játék', fizika: 'Fizika', vicces: 'Vicces pillanat', bemutato: 'Bemutató / magyarázat', hir: 'Hír / frissítés', egyeb: 'Egyéb' } as const;
export type Tag = keyof typeof TAGS;
export const SEVERITY = { kritikus: 'Kritikus', kozepes: 'Közepes', kicsi: 'Kicsi' } as const;
export type Severity = keyof typeof SEVERITY;
export const SENTIMENT = { jo: 'dicséret', rossz: 'kifogás', kerdes: 'kérdés', keres: 'kérés', semleges: 'egyéb' } as const;
export type Sentiment = keyof typeof SENTIMENT;

export type Measures = { durationS: number; width: number; height: number; fps: number | null; cuts: number; longestShotS: number; firstActionS: number | null; hasSubtitles: boolean; hasAudio: boolean; lufs: number | null };
/** Átlagos snitthossz: a Claude által számolt jelenetváltásokból – közelítő szám. */
export const avgShot = (m: Pick<Measures, 'durationS' | 'cuts'>) => Math.round((m.durationS / (m.cuts + 1)) * 10) / 10;
const VERTICAL: Channel[] = ['tiktok', 'instagram'];

/** A mért adatból következő felső határok: amit a mérés cáfol, arra nem járhat magas pont. */
export function caps(m: Measures, channel: Channel): Partial<Record<CriterionKey, { max: number; why: string }>> {
  const c: Partial<Record<CriterionKey, { max: number; why: string }>> = {};
  if (m.firstActionS === null || m.firstActionS > 2) c.hook = { max: 7, why: 'az első 2 másodpercben nem történik semmi' };
  if (!m.hasAudio) c.hang = { max: 5, why: 'nincs hangja' };
  if (VERTICAL.includes(channel) && m.height <= m.width) c.platform = { max: 5, why: 'nem álló formátumú' };
  return c;
}
export function capScores(s: Scores, m: Measures, channel: Channel): Scores {
  const c = caps(m, channel);
  return Object.fromEntries(CRITERIA.map(({ key }) => { const x = s[key], k = c[key];
    return [key, k && x.points > k.max ? { points: k.max, why: `${x.why} (Legfeljebb ${k.max} pont, mert ${k.why}.)`.trim() } : x]; })) as Scores;
}
export const totalScore = (s: Scores) => CRITERIA.reduce((n, c) => n + s[c.key].points, 0);
/** Súlyos félreérthetőség vagy termékhiba esetén a ponttól függetlenül nem mehet ki. */
export const verdictOf = (score: number, critical: string): Verdict => (critical.trim() || score < FIX ? 'ne' : score < GO ? 'javitas' : 'mehet');

export type Fix = { from: number; to: number; problem: string; fix: string; severity: Severity };
export type Segment = { from: number; to: number; what: string };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}${s % 1 >= 0.05 ? `,${Math.floor((s % 1) * 10 + 0.001)}` : ''}`;

/** Az időkódok a videón belül vannak-e; pontok és mérések ésszerűek-e. */
export function reviewProblems(x: { measures: Measures; scores: Scores; fixes: Fix[]; segments: Segment[]; critical: string }, kind: 'regi' | 'uj' | 'versenytars', channel: Channel): string[] {
  const out: string[] = [], d = x.measures.durationS, m = x.measures;
  const inside = (a: { from: number; to: number }) => a.from >= 0 && a.to >= a.from && a.to <= d + 0.5;
  for (const f of x.fixes) if (!inside(f)) out.push(`a javítás időkódja (${f.from}–${f.to}) nincs a ${d} mp-es videóban`);
  for (const s of x.segments) if (!inside(s)) out.push(`a szakasz időkódja (${s.from}–${s.to}) nincs a ${d} mp-es videóban`);
  if (m.firstActionS !== null && m.firstActionS > d) out.push('az első akció ideje hosszabb, mint a videó');
  if (m.longestShotS > d + 0.5) out.push('a leghosszabb snitt hosszabb, mint a videó');
  if (m.longestShotS + 0.5 < d / (m.cuts + 1)) out.push('a leghosszabb snitt rövidebb az átlagosnál – mérd újra');
  for (const c of CRITERIA) { const p = x.scores[c.key].points; if (p > c.max) out.push(`${c.label}: ${p} pont, a legtöbb ${c.max}`); }
  if (kind === 'uj' && !out.length && verdictOf(totalScore(capScores(x.scores, m, channel)), x.critical) !== 'mehet' && !x.fixes.length) out.push('80 pont alatt legalább egy időkódos javítás kell');
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------------------------
// Tanulás: a saját régi videók egymáshoz mérve, platformonként
// ---------------------------------------------------------------------------------------------
export const MIN_VIDEOS = 5, MIN_SIDE = 3;
export type LearnVideo = { id: string; title: string; channel: Channel; measures: Measures; hookType: HookType; tags: Tag[]; views7: number | null; viewsLate: number | null };
export type Side = { label: string; n: number; median: number };
export type Comparison = { key: string; better: Side; worse: Side };
export type PlatformLearning = { channel: Channel; basis: '7nap' | 'mai'; n: number; missing: number; median: number | null; videos: { id: string; title: string; views: number; ratio: number | null }[]; comparisons: Comparison[] };

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/**
 * Platformonként: medián legalább 5 mért videóból; összehasonlítás csak akkor, ha mindkét oldalon van legalább 3.
 * Alap: a 7. napi nézés, vagy – ha abból kevesebb van – a legalább 28 napos videók mai nézése. A kettőt nem keverjük.
 */
export function learn(all: LearnVideo[]): PlatformLearning[] {
  const out: PlatformLearning[] = [];
  for (const channel of [...new Set(all.map((v) => v.channel))]) {
    const mine = all.filter((v) => v.channel === channel);
    const n7 = mine.filter((v) => v.views7 !== null).length, late = mine.filter((v) => v.viewsLate !== null).length;
    const basis = n7 >= late ? '7nap' as const : 'mai' as const;
    const vs = mine.map((v) => ({ ...v, views: basis === '7nap' ? v.views7 : v.viewsLate })).filter((v): v is typeof v & { views: number } => v.views !== null);
    const med = vs.length >= MIN_VIDEOS ? median(vs.map((v) => v.views)) : null;
    const comparisons: Comparison[] = [];
    const cmp = (key: string, la: string, lb: string, inA: (v: (typeof vs)[number]) => boolean) => {
      const a = vs.filter(inA), b = vs.filter((v) => !inA(v));
      if (med === null || a.length < MIN_SIDE || b.length < MIN_SIDE) return;
      const A = { label: la, n: a.length, median: median(a.map((v) => v.views))! }, B = { label: lb, n: b.length, median: median(b.map((v) => v.views))! };
      if (A.median !== B.median) comparisons.push(A.median > B.median ? { key, better: A, worse: B } : { key, better: B, worse: A });
    };
    const hu = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
    cmp('elso_akcio', 'akció az első 2 mp-ben', 'később indul az akció', (v) => v.measures.firstActionS !== null && v.measures.firstActionS <= 2);
    const len = median(vs.map((v) => v.measures.durationS)), shot = median(vs.map((v) => avgShot(v.measures)));
    if (len !== null) cmp('hossz', `legfeljebb ${hu(len)} mp hosszú`, `${hu(len)} mp-nél hosszabb`, (v) => v.measures.durationS <= len);
    if (shot !== null) cmp('ritmus', `átlag snitt legfeljebb ${hu(shot)} mp`, `átlag snitt ${hu(shot)} mp-nél hosszabb`, (v) => avgShot(v.measures) <= shot);
    cmp('felirat', 'van felirat', 'nincs felirat', (v) => v.measures.hasSubtitles);
    for (const h of Object.keys(HOOK_TYPES) as HookType[]) cmp(`kezdes_${h}`, `kezdés: ${HOOK_TYPES[h].toLowerCase()}`, 'más kezdés', (v) => v.hookType === h);
    for (const t of Object.keys(TAGS) as Tag[]) cmp(`tema_${t}`, `téma: ${TAGS[t].toLowerCase()}`, 'más téma', (v) => v.tags.includes(t));
    out.push({ channel, basis, n: vs.length, missing: Math.max(0, MIN_VIDEOS - vs.length), median: med, comparisons,
      videos: vs.map((v) => ({ id: v.id, title: v.title, views: v.views, ratio: med ? Math.round((v.views / med) * 10) / 10 : null })).sort((a, b) => b.views - a.views) });
  }
  return out.sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------------------------------------
// A videófájl linkje
// ---------------------------------------------------------------------------------------------
/** Letölthető videófájl linkje (Dropbox / Google Drive / Steam-trailer). A posztlinkből a videó nem nézhető meg. */
export function fileLink(input: string): { url: string; download: string } | { error: string } {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return { error: 'Ez nem érvényes link.' }; }
  if (u.protocol !== 'https:' || u.username || u.port) return { error: 'A link https://-sel kezdődjön.' };
  const h = u.hostname.toLowerCase().replace(/^www\./, '');
  if (/(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch)$/.test(h)) return { error: 'Ide a videófájl Dropbox-linkje kell. A kitett poszt linkjéből a videó nem nézhető meg.' };
  if (h === 'dropbox.com') {
    if (/^\/(scl\/fo|sh)\//.test(u.pathname)) return { error: 'Ez egy mappa linkje. Egy videófájl linkjét add meg.' };
    if (!/^\/(scl\/fi|s)\//.test(u.pathname)) return { error: 'Ez nem megosztási link. A Dropboxban: a videó mellett Megosztás → Link másolása.' };
    const d = new URL(u); d.hostname = 'www.dropbox.com'; d.searchParams.set('dl', '1');
    return { url: u.toString(), download: d.toString() };
  }
  if (h === 'drive.google.com') {
    const id = /^\/file\/d\/([\w-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id');
    return id && /^[\w-]{10,}$/.test(id) ? { url: u.toString(), download: `https://drive.google.com/uc?export=download&id=${id}` } : { error: 'Egy videófájl megosztási linkjét add meg.' };
  }
  if (h.endsWith('.steamstatic.com')) return { url: u.toString(), download: u.toString() };
  return { error: 'Csak Dropbox- vagy Google Drive-link adható meg.' };
}
/** Feltöltés az appba (videótár): legfeljebb 400 MB; a 400 000 000 bájt ugyanaz a határ, amit a Claude letöltésnél használ. */
export const MAX_VIDEO_BYTES = 400_000_000;
export const UPLOAD_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
/** A fájl típusa: a böngésző szerint, vagy (ha a telefon nem mondja meg) a kiterjesztésből. */
export function uploadType(name: string, type: string): string | null {
  const t = type.toLowerCase().split(';')[0].trim();
  if (UPLOAD_TYPES[t]) return t;
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return !t || t === 'application/octet-stream' || t === 'video/x-m4v' ? (ext === 'mp4' || ext === 'm4v' ? 'video/mp4' : ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : null) : null;
}
/** Hetente ennyi videót néz át a Claude (Dani 2026-12-29: a kezdő keret); a többi sorban vár. */
export const WEEKLY_REVIEWS = 10;

/** Mennyire jó a Claude ítélete Dani döntéseihez képest. Az automatikus mód jóváhagyás nélkül csak ezután kerülhet szóba – és arról is Dani dönt. */
export const TRUST = { videos: 20, pct: 90 } as const;
export type Agreement = { n: number; same: number; pct: number | null; serious: number; ready: boolean };
export function agreement(rows: { verdict: Verdict; human: 'igen' | 'nem'; serious: boolean }[]): Agreement {
  const n = rows.length, same = rows.filter((r) => (r.verdict === 'mehet') === (r.human === 'igen')).length, serious = rows.filter((r) => r.verdict === 'mehet' && r.serious).length;
  return { n, same, pct: n ? Math.floor((same / n) * 100) : null, serious, ready: n >= TRUST.videos && same / n >= TRUST.pct / 100 && serious === 0 };
}

export const canReview = (url: string) => !('error' in fileLink(url));

export type Theme = { label: string; sentiment: Sentiment; count: number; quotes: string[] };
export type ReviewResult = { diagnosis: string; promise: string; hookType: HookType; tags: Tag[]; segments: Segment[]; fixes: Fix[]; hooks: { what: string; overlay: string }[]; title: string; caption: string; risks: string; critical: string; changes: string; uncertain: string; themes: Theme[]; /** a versenytársak Steam-trailereihez képest */ versus?: string };
export const VIDEO_STATUS_LABEL = { claude_nezi: 'A Claude nézi', kesz: 'Kész', hiba: 'Nem sikerült' } as const;
export type VideoStatus = keyof typeof VIDEO_STATUS_LABEL;
export const IDEA_STATUS_LABEL = { claude_irja: 'A Claude írja', uj: 'Új ötlet', felvesszuk: 'Felvesszük', kesz: 'Elkészült', elvetve: 'Elvetve' } as const;
export type IdeaStatus = keyof typeof IDEA_STATUS_LABEL;
export type Shot = { what: string; seconds: number };
