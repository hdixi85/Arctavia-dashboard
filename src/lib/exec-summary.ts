import { q, q1 } from './db';
import { shownScore } from './ps-subs';
import { autoWaiting, CAT_LABEL, type Category } from './autonomy';
import { humanDecisions } from './decisions';

/**
 * Vezetői összefoglaló a Ma oldal tetején (Dani 2026-12-16: „legyen up to date és jobb, ne csak 1 játékot ajánljon, hanem írja le, mi volt tegnap,
 * hány emailre válaszolt és hánynál kell emberi döntés; lehessen kibontani”). A leírás 4.1 (legfeljebb 150 szó, valódi adat vagy „nincs adat”)
 * és 5.3 („hány érkezett, hány automatikusan intézett, hány emberi döntés szükséges”) szerint.
 * Minden szám az adatbázisból jön, minden oldalbetöltéskor frissen – nincs AI, nincs becslés, nincs kitalált szám.
 */
export type ExecLine = { threadId: string; title: string; note: string;
  /** human: nálad van (= „Döntésre vár”), soon: hamarosan magától kimegy, writing: a Claude még írja a választ */
  kind?: 'human' | 'soon' | 'writing' };
export type ExecSummary = {
  at: string;
  yesterday: { inbound: number; informational: number; pitches: number; sent: number; auto: number };
  today: { inbound: number; informational: number; pitches: number; sent: number; auto: number };
  waiting: { total: number; soon: number; writing: number; byReason: { label: string; n: number }[]; lines: ExecLine[] };
  autoSent: ExecLine[];
  topGames: { threadId: string; name: string; scoreMin: number; scoreMax: number; score: number; prescreen: string }[];
  spam: { folder: number; inbox: number };
  negatives: number;
  /** nyitott projekt-döntés – a „Rád vár” csempében a levelek mellett ezek vannak */
  projectDecisions: number;
  text: string;
};

const DAY = `date_trunc('day', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest'`;
/** [from, to) – tegnap és ma eddig, budapesti idő szerint */
const WIN = { tegnap: [`${DAY} - interval '1 day'`, DAY], ma: [DAY, `now() + interval '1 minute'`] } as const;

async function windowCounts(w: readonly [string, string]) {
  const r = await q1<{ inbound: number; informational: number; pitches: number; sent: number; auto: number }>(`SELECT
      (SELECT count(*) FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
        WHERE m.direction = 'in' AND m.sent_at >= ${w[0]} AND m.sent_at < ${w[1]} AND t.category = 'normal' AND NOT t.internal)::int AS inbound,
      (SELECT count(*) FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
        WHERE m.direction = 'in' AND m.sent_at >= ${w[0]} AND m.sent_at < ${w[1]} AND t.category <> 'normal')::int AS informational,
      (SELECT count(*) FROM mail_threads t WHERE t.is_pitch AND t.first_seen_at >= ${w[0]} AND t.first_seen_at < ${w[1]})::int AS pitches,
      (SELECT count(*) FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
        WHERE m.direction = 'out' AND m.sent_at >= ${w[0]} AND m.sent_at < ${w[1]} AND NOT t.internal)::int AS sent,
      (SELECT count(*) FROM auto_sends s WHERE NOT s.dry_run AND s.status IN ('elkuldve', 'ellenorzes_alatt') AND s.created_at >= ${w[0]} AND s.created_at < ${w[1]})::int AS auto`);
  return r!;
}

const n = (x: number, one: string) => `${x} ${one}`;

/** A rövid szöveg (≤ 150 szó) – csak a fenti számokból. */
export function execText(s: Omit<ExecSummary, 'text'>): string {
  const y = s.yesterday, t = s.today, parts: string[] = [];
  parts.push(`Tegnap ${n(y.inbound, 'levél jött')}${y.pitches ? ` (${y.pitches} új játékbeküldés)` : ''}${y.informational ? `, mellette ${y.informational} hírlevél / értesítés` : ''}. `
    + `${n(y.sent, 'levelet küldtünk')}, ebből ${y.auto} ment ki magától.`);
  parts.push(`Ma eddig ${n(t.inbound, 'levél jött')}, ${t.sent} ment ki (${t.auto} magától).`);
  const w = s.waiting;
  const pd = s.projectDecisions;
  if (!w.total && !pd) parts.push('Most egy levél sem vár a döntésedre.');
  else {
    const human = w.total - w.soon - w.writing;
    const why = w.byReason.slice(0, 2).map((r) => `${r.n} – ${r.label.replace(/\.$/, '').toLowerCase()}`).join('; ');
    parts.push(`Most ${n(human, 'levél vár a döntésedre')}${why ? ` (${why})` : ''}${pd ? `, és ${pd} projekt-döntés` : ''}${w.writing ? `; ${w.writing} levélre a Claude még ír választ` : ''}${w.soon ? `; ${w.soon} hamarosan magától kimegy` : ''}.`);
  }
  if (s.topGames.length) parts.push(`Legjobb játékok: ${s.topGames.map((g) => `${g.name} ${band(g)} pont`).join(', ')}.`);
  if (s.negatives) parts.push(`${n(s.negatives, 'negatív fejlemény')} a projekteknél.`);
  if (s.spam.folder) parts.push(`${n(s.spam.folder, 'levél')} lehet valódi a Gmail Spam mappájában – nézd át.`);
  return parts.join(' ');
}
/** egy szám (Dani 2026-12-16): a várható pont */
export const band = (g: { score: number }) => `${g.score}`;

/** Rövid ok a „miért vár rád” listához (a „Miért nem ment ki magától?” kódjaiból). */
const SHORT: Record<string, string> = {
  nincs_tema: 'nem rutin – te döntesz', tema_ki: 'a téma nincs önállóra kapcsolva', kockazat: 'kockázati jelölés', penzugy: 'pénzügy',
  hatarido: 'döntési határidő', ai_hiba: 'tartalék szöveg', kezi: 'kézi tervezet', nem_kell_valasz: '„nem igényel választ” javaslat', ai_var: 'AI-feldolgozásra vár',
  futo_projekt: 'futó projekt (tárgyalás)', coach: 'nyitott „Mit változtassak?” kérés', spam_gyanu: 'spam-gyanú', szabaly_utkozes: 'két szabály ütközik', mar_megprobalta: 'a küldés nem sikerült',
  nincs_elutasitasi_alap: 'elutasítás, de nem biztos az előszűrés', jogi: 'szerződés / NDA / kizárólagosság', build_kiprobalatlan: 'kipróbálatlan build', lezaras_feltetel: 'lezárás, de a feltételei nem teljesülnek',
  qa_feltetel: 'tesztelés utáni visszajelzés, de ember dönt',
};

/** negatives: a Ma oldal „negatív fejlemény” csempéjének száma (ugyanaz a lekérdezés, az overview adja át). */
export async function execSummary(opts: { negatives: number; projectDecisions?: number }): Promise<ExecSummary> {
  const [yesterday, today] = await Promise.all([windowCounts(WIN.tegnap), windowCounts(WIN.ma)]);
  // „vár a döntésedre” = ugyanaz, mint a „Rád vár” csempe levelei (humanDecisions, a saját emlékeztető-tervezet is) – Dani 2026-12-17: ne legyen két különböző szám
  const human = await humanDecisions();
  const waitingThreads = await q<{ id: string; title: string }>(`SELECT t.id, coalesce(nullif(t.topic, ''), t.subject) AS title FROM mail_threads t
     WHERE (t.hidden_at IS NULL AND t.category = 'normal' AND t.state = 'valaszra_var') OR t.id = ANY($1) ORDER BY t.last_message_at DESC NULLS LAST`, [[...human.keys()]]);
  const why = new Map((await autoWaiting()).map((w) => [w.threadId, w.reasons.map((r) => r.code as string)]));
  const counts = new Map<string, number>();
  let soon = 0, writing = 0;
  const lines: ExecLine[] = [];
  for (const t of waitingThreads) {
    const codes = (why.get(t.id) ?? ['nincs_tervezet']).filter((c) => c !== 'kuldes_folyamatban');
    if (!human.has(t.id)) {
      if (!codes.length || codes.every((c) => c === 'varakozas')) { soon++; lines.push({ threadId: t.id, title: t.title, note: 'hamarosan magától kimegy', kind: 'soon' }); }
      else { writing++; lines.push({ threadId: t.id, title: t.title, note: 'a Claude még írja a választ', kind: 'writing' }); }
      continue;
    }
    const real = codes.filter((c) => c !== 'varakozas' && c !== 'ai_var' && c !== 'pont_var' && c !== 'pont_regi');
    const main = real.find((c) => c !== 'tema_ki') ?? real[0] ?? codes[0];
    const label = SHORT[main] ?? main;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    lines.push({ threadId: t.id, title: t.title, note: real.map((c) => SHORT[c] ?? c).join(', '), kind: 'human' });
  }
  const autoSent = (await q<{ thread_id: string; title: string; category: Category; created_at: string }>(`SELECT s.thread_id, coalesce(nullif(t.topic, ''), t.subject) AS title, s.category, s.created_at
      FROM auto_sends s JOIN mail_threads t ON t.id = s.thread_id
     WHERE NOT s.dry_run AND s.status IN ('elkuldve', 'ellenorzes_alatt') AND s.created_at >= ${WIN.tegnap[0]} ORDER BY s.created_at DESC LIMIT 30`))
    .map((r) => ({ threadId: r.thread_id, title: r.title, note: CAT_LABEL[r.category] ?? r.category }));
  const topGames = (await q<{ thread_id: string; name: string; score_min: string; score_max: string; prescreen: string }>(`SELECT * FROM (
      SELECT DISTINCT ON (s.thread_id) s.thread_id, coalesce(nullif(s.game_name, ''), nullif(t.topic, ''), t.subject) AS name, s.score_min, s.score_max, s.prescreen, s.created_at
        FROM publisher_scores s JOIN mail_threads t ON t.id = s.thread_id LEFT JOIN projects p ON p.id = t.project_id
       WHERE t.hidden_at IS NULL AND t.last_message_at > now() - interval '45 days' AND (p.id IS NULL OR (p.deleted_at IS NULL AND p.status = 'aktiv'))
       ORDER BY s.thread_id, s.created_at DESC) x
     WHERE x.prescreen <> 'nem_ment_at' ORDER BY (x.score_min + x.score_max) DESC, x.score_min DESC LIMIT 3`))
    .map((r) => ({ threadId: r.thread_id, name: r.name, scoreMin: Math.round(Number(r.score_min)), scoreMax: Math.round(Number(r.score_max)), score: shownScore(Number(r.score_min), Number(r.score_max)), prescreen: r.prescreen }));
  const sp = (await q1<{ folder: number; inbox: number }>(`SELECT
      (SELECT count(*) FROM spam_candidates WHERE status = 'uj' AND legit)::int AS folder,
      (SELECT count(*) FROM mail_threads t WHERE t.spam_verdict IS NOT NULL AND t.spam_decided IS NULL AND t.hidden_at IS NULL AND t.category = 'normal')::int AS inbox`))!;
  const negatives = opts.negatives;
  const base = {
    at: new Date().toISOString(), yesterday, today,
    waiting: { total: waitingThreads.length, soon, writing, byReason: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([label, k]) => ({ label, n: k })), lines },
    autoSent, topGames, spam: sp, negatives, projectDecisions: opts.projectDecisions ?? 0,
  };
  return { ...base, text: execText(base) };
}
