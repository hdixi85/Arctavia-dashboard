import { DIMENSIONS, isPoint, STORY, type DimKey } from './qa-dims';

/**
 * A QA-threadbe írt tesztelői válaszok beolvasása (V1.8 8.1/4; Dani 2026-12-22: „O valaszol a slackben es az agent beolvassa es felteszi az appba”).
 * Tiszta függvények. Pontot SOHA nem találunk ki: csak az számít, amit a tesztelő egyértelműen a kérdéshez írt (sorszám vagy a szempont neve + egész 0–10).
 * Bizonytalan forma (7,5 · 8–9 · „3 perc után…”) → nem kerül be, a hiányzók közt marad.
 */
export type TextKey = 'strengths' | 'weaknesses' | 'bugs' | 'suggestions' | 'overall';
export type ThreadKey = DimKey | 's_story' | TextKey | 'device' | 'playtimeMin' | 'build' | 'testedOn' | 'critical';
export type ThreadValue = string | number | boolean;
export type Answer = { value: ThreadValue; quote: string };

/** A threadbe kitett kérdések – a sorszám a válasz kulcsa, ezért a sorrend rögzített. */
export const QUESTIONS: { key: ThreadKey; label: string; ask: string }[] = [
  { key: 's_gameplay', label: DIMENSIONS[0].label, ask: 'mennyire élvezetes játszani?' },
  { key: 's_visual', label: DIMENSIONS[1].label, ask: 'mennyire jó a látvány?' },
  { key: 's_technical', label: DIMENSIONS[2].label, ask: 'mennyire fut simán, hibák nélkül?' },
  { key: 's_vr', label: DIMENSIONS[3].label, ask: 'mennyire kényelmes és természetes VR-ban?' },
  { key: 's_unique', label: DIMENSIONS[4].label, ask: 'mennyire más, mint a többi játék?' },
  { key: 's_replay', label: DIMENSIONS[5].label, ask: 'mennyire vennéd elő újra?' },
  { key: 's_commercial', label: DIMENSIONS[6].label, ask: 'szerinted mennyire venné meg a közönség?' },
  { key: 'strengths', label: 'Erősségek', ask: 'mi tetszett a legjobban?' },
  { key: 'weaknesses', label: 'Gyengeségek', ask: 'mi nem volt jó?' },
  { key: 'bugs', label: 'Hibák', ask: 'milyen hibát találtál, és hogyan lehet előidézni? (ha nem volt: nincs)' },
  { key: 'suggestions', label: 'Javaslatok', ask: 'min változtatnál?' },
  { key: 'overall', label: 'Összbenyomás', ask: 'egy-két mondatban milyen a játék?' },
  { key: 'device', label: 'Eszköz', ask: 'min játszottál? (pl. Quest 3)' },
  { key: 'playtimeMin', label: 'Játékidő', ask: 'hány percet játszottál?' },
  { key: 'build', label: 'Build', ask: 'melyik verziót próbáltad?' },
  { key: 'testedOn', label: 'Teszt dátuma', ask: 'mikor játszottál? (pl. ma vagy 2026.12.22)' },
  { key: 'critical', label: 'Kritikus probléma', ask: 'volt összeomlás, játszhatatlan rész vagy rosszullét? (igen / nem)' },
  { key: 's_story', label: STORY.label, ask: 'mennyire jó a történet?' },   // csak ha a feladatnál be van kapcsolva; a végén, hogy a többi sorszám ne változzon
];
export const labelOf = (k: ThreadKey) => QUESTIONS.find((x) => x.key === k)!.label;
export const TEXT_KEYS: TextKey[] = ['strengths', 'weaknesses', 'bugs', 'suggestions', 'overall'];
export const isDim = (k: string): k is DimKey => DIMENSIONS.some((d) => d.key === k);
/** Ponttal megválaszolható kérdés (a 7 szempont + a történet). */
export const isScored = (k: string): k is DimKey | 's_story' => isDim(k) || k === 's_story';
export const isText = (k: string): k is TextKey => (TEXT_KEYS as string[]).includes(k);

const NAMES: [ThreadKey, RegExp][] = [
  ['s_gameplay', /^(játékmenet|élvezet|gameplay)/i], ['s_visual', /^(vizuális|vizualitás|látvány|grafika)/i], ['s_technical', /^(technikai|technika|teljesítmény)/i],
  ['s_vr', /^(vr|irányítás|komfort)(?!\p{L})/iu], ['s_unique', /^(egyediség|egyedi)/i], ['s_replay', /^(újrajátszhatóság|újrajátszás)/i], ['s_commercial', /^(kereskedelmi|eladhatóság)/i],
  ['s_story', /^(történet|sztori|story)/i], ['strengths', /^erősség/i], ['weaknesses', /^gyengeség/i], ['bugs', /^(hibák?|bugok|bug)(?!\p{L})/iu], ['suggestions', /^javaslat/i], ['overall', /^(összbenyomás|összességében|összegzés)/i],
  ['device', /^(eszköz|headset|platform)/i], ['playtimeMin', /^(játékidő|játszott idő)/i], ['build', /^(tesztelt )?(build|verzió)/i], ['testedOn', /^(teszt )?(dátuma?|napja)/i],
  ['critical', /^kritikus/i],
];
const nameOf = (s: string) => NAMES.find(([, re]) => re.test(s))?.[0] ?? null;

/** Slack-szöveg → sima szöveg (a &amp; &lt; &gt; visszaalakítva, a félkövér / dőlt jelölés nélkül). */
export const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\u00a0/g, ' ').replace(/(^|\s)[*_~]+(?=\S)|(?<=\S)[*_~]+(?=\s|$|[.,:;])/gm, '$1');

/** Egész 0–10 a szöveg elején; tört, tartomány vagy mértékegységes szám nem pont. */
export function parseScore(s: string): number | null {
  const m = /^(10|\d)(?!\d)(?:\s*\/\s*10(?!\d))?(?!\s*[.,\-–—/]\s*\d)\s*(?:pont(?!\p{L}))?\s*(?:$|[-–—(,;.:!]|(?:mert|de)(?!\p{L}))/iu.exec(s.trim());
  return m && isPoint(Number(m[1])) ? Number(m[1]) : null;
}
/** Játékidő percben: „40”, „40 perc”, „1,5 óra”, „1 óra 20 perc”. Más forma: null. */
export function parseMinutes(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/^(kb\.?|körülbelül|nagyjából|összesen)\s*/, '').replace(/[.!]+$/, '');
  const m = /^(\d{1,4})\s*(?:p|perc|perces|percet|min)?$/.exec(t);
  let n: number | null = m ? Number(m[1]) : null;
  if (n === null) {
    const h = /^(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:h|ó|óra|órát)(?:\s*(?:és\s*)?(\d{1,2})\s*(?:p|perc|percet))?$/.exec(t);
    if (h) n = Math.round(Number(h[1].replace(',', '.')) * 60) + Number(h[2] ?? 0);
  }
  return n !== null && n >= 1 && n <= 10000 ? n : null;
}
/** Dátum: ma, tegnap, 2026.12.22 / 2026-12-22, 12.22 (az üzenet évében). `day` = az üzenet budapesti napja. */
export function parseDay(s: string, day: string): string | null {
  const t = s.trim().toLowerCase().replace(/[.!]+$/, '');
  const shift = (n: number) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  if (t === 'ma') return day;
  if (t === 'tegnap') return shift(-1);
  if (t === 'tegnapelőtt') return shift(-2);
  const m = /^(?:(\d{4})\s*[.\-/]\s*)?(\d{1,2})\s*[.\-/]\s*(\d{1,2})$/.exec(t);
  if (!m) return null;
  const mk = (y: number) => `${y}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  let out = mk(m[1] ? Number(m[1]) : Number(day.slice(0, 4)));
  if (!m[1] && out > day) out = mk(Number(day.slice(0, 4)) - 1);   // januárban írt „12.30”
  const d = new Date(out + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === out && out <= day ? out : null;
}

function valueFor(k: ThreadKey, raw: string, day: string): ThreadValue | null {
  const s = raw.trim();
  if (isScored(k)) return parseScore(s);
  if (k === 'playtimeMin') return parseMinutes(s);
  if (k === 'testedOn') return parseDay(s, day);
  if (k === 'critical') return /^igen(?!\p{L})/iu.test(s) ? true : /^(nem|nincs)(?!\p{L})/iu.test(s) ? false : null;
  if (k === 'device' || k === 'build') return s && s.length <= 120 && !/^[-–—]$/.test(s) ? s : null;
  return s || null;
}

/** Egy üzenet válaszai + maradt-e olyan szöveg, amit nem tudtunk kérdéshez kötni. */
export function parseNote(text: string, day: string): { answers: Partial<Record<ThreadKey, Answer>>; rest: string } {
  const answers: Partial<Record<ThreadKey, Answer>> = {};
  const rest: string[] = [];
  let cur: { key: TextKey; no: number; lines: string[] } | null = null;
  const flush = () => {
    if (cur) { const v = cur.lines.join('\n').trim(); if (v) answers[cur.key] = { value: v.slice(0, 4000), quote: v.slice(0, 200) }; }
    cur = null;
  };
  for (const line of plain(text).split(/\r?\n/)) {
    const t = line.trim().replace(/^(?:[>•◦]\s*)+/, '');
    if (!t) { cur?.lines.push(''); continue; }
    // „1: 8, 2: 7, 3: 6 …” egy sorban
    const pairs = [...t.matchAll(/([1-7])\s*[:.)=]\s*(10|\d)(?!\d)(?:\s*\/\s*10(?!\d))?/g)];
    if (!cur && pairs.length >= 2 && /^(?:\s*[1-7]\s*[:.)=]\s*(?:10|\d)(?!\d)(?:\s*\/\s*10(?!\d))?\s*(?:[,;]\s*|\s+|$))+$/.test(t) && new Set(pairs.map((p) => p[1])).size === pairs.length) {
      for (const p of pairs) answers[QUESTIONS[Number(p[1]) - 1].key] = { value: Number(p[2]), quote: t.slice(0, 200) };
      continue;
    }
    // pontosan hét pont egymás után, a kérdések sorrendjében („8, 7, 6, 6, 7, 8, 7”)
    if (!cur && /^(?:10|\d)(?:\s*[,;]\s*|\s+)(?:(?:10|\d)(?:\s*[,;]\s*|\s+)){5}(?:10|\d)$/.test(t)) {
      t.split(/[,;\s]+/).forEach((n, i) => { answers[DIMENSIONS[i].key] = { value: Number(n), quote: t }; });
      continue;
    }
    const num = /^(\d{1,2})\s*(?:[):]\s*|\.\s*)(.*)$/.exec(t);
    const no = num ? Number(num[1]) : 0;
    let key: ThreadKey | null = null, body = '';
    // „12.22-én …” dátum, nem a 12. kérdés: kétjegyű / szöveges sorszám után pontnál szóköz kell („1.8” = az 1. kérdés 8 pontja)
    if (num && no >= 1 && no <= QUESTIONS.length && !(no > 7 && /^\d{1,2}\.\d/.test(t))) {
      body = num[2].trim();
      // ha a sorszám után a szempont neve is ott van („1. Játékmenet / élvezet: 8”), a név dönt
      const nm = nameOf(body), col = body.search(/[:=]/);
      if (nm && col >= 0 && col <= 60) { key = nm; body = body.slice(col + 1).trim(); }
      else if (nm && isScored(nm)) { const s = /(\d.*)$/.exec(body); key = nm; body = s?.[1] ?? ''; }
      else key = QUESTIONS[no - 1].key;
      // szöveges válasz (pl. hiba lépései) közben a visszaugró sorszám nem új válasz, hanem a szöveg része
      if (cur && no <= cur.no) key = null;
    } else {
      const nm = nameOf(t), col = t.search(/[:=]/);
      if (nm && col >= 0 && col <= 60) { key = nm; body = t.slice(col + 1).trim(); }
      else if (nm && isScored(nm) && !cur) { const s = /^[^\d]{2,60}?\s(\d.*)$/.exec(t); if (s && parseScore(s[1]) !== null && /^(?:10|\d)(?:\s*\/\s*10)?\.?$/.test(s[1].trim())) { key = nm; body = s[1]; } }
    }
    if (key && isText(key)) { flush(); cur = { key, no: QUESTIONS.findIndex((x) => x.key === key) + 1, lines: body ? [body] : [] }; continue; }
    if (key) {
      const v = valueFor(key, body, day);
      if (v !== null) { flush(); answers[key] = { value: v, quote: t.slice(0, 200) }; continue; }
      if (cur) { cur.lines.push(line.trimEnd()); continue; }
      if (body) rest.push(t);
      continue;
    }
    if (cur) cur.lines.push(line.trimEnd()); else rest.push(t);
  }
  flush();
  return { answers, rest: rest.join('\n').trim() };
}
