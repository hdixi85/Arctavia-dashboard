import { DIMENSIONS, qaScore, type DimKey } from '../qa-dims';

/**
 * Slack-üzenetek és -űrlapok (Block Kit) – tiszta függvények.
 * A QA-csatornába NEM kerül: nyers kulcs, pénzügyi adat, tárgyalás, privát e-mail, Publisher Score, build/demó link
 * (az lehet bizalmas – a tesztelő az appban, belépve látja). Csak ellenőrzött bolti link mehet.
 */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STATUS: Record<string, string> = { assigned: 'tesztelésre vár', in_progress: 'tesztelés folyamatban', submitted: 'értékelés beküldve – átnézésre vár', reviewed: 'átnézve', retest_required: 'újrateszt kell', cancelled: 'visszavonva' };
const day = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s + 'T12:00:00Z'));
const mention = (slackUser: string | null, name: string) => (slackUser && /^[UW][A-Z0-9]{2,}$/.test(slackUser) ? `<@${slackUser}>` : esc(name));

export type MainData = { assignmentId: string; gameName: string; storeUrl: string | null; platform: string; build: string; genre: string; dueOn: string; status: string;
  testerName: string; testerSlack: string | null; appUrl: string; retest: boolean };

export function mainMessage(d: MainData) {
  const lines = [
    [d.platform && `Platform: ${esc(d.platform)}`, d.build && `Build: ${esc(d.build)}`].filter(Boolean).join(' | '),
    d.genre ? `Rövid leírás: ${esc(d.genre)}` : '',
    d.storeUrl ? `Bolti oldal: <${d.storeUrl}|${esc(d.gameName)}>` : '',
    `Hozzáférés (build / kulcs): biztonságosan az Arctavia appban, a kijelölt tesztelőnek.`,
    `Tesztelő: ${mention(d.testerSlack, d.testerName)} | Határidő: ${day(d.dueOn)} | Státusz: *${STATUS[d.status] ?? d.status}*`,
  ].filter(Boolean);
  const title = `${d.retest ? 'Újrateszt' : 'Új játék tesztelésre'}: ${d.gameName}`;
  return {
    text: `${title} – tesztelő: ${d.testerName}, határidő: ${d.dueOn}`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150) } },
      { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n') } },
      { type: 'actions', elements: [{ type: 'button', action_id: 'qa_open_app', text: { type: 'plain_text', text: 'Tesztfeladat megnyitása' }, url: `${d.appUrl}/teszteles/${d.assignmentId}` }] },
    ],
  };
}

export function threadIntro(d: { assignmentId: string; testerSlack: string | null; testerName: string; appUrl: string }) {
  const crit = DIMENSIONS.map((x, i) => `${i + 1}. ${x.label}`).join('\n');
  return {
    text: 'Kérlek, próbáld ki a játékot, és töltsd ki a hét értékelési szempontot (1–10).',
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `${mention(d.testerSlack, d.testerName)} Kérlek, próbáld ki a játékot, ide a threadbe írhatod a tapasztalataidat, és töltsd ki a hét értékelési szempontot (mindegyik 1–10 egész pont):\n${crit}\nKell még: erősségek, gyengeségek, hibák (lépésről lépésre), javaslatok, összbenyomás, eszköz, játékidő, build, teszt dátuma és annak megerősítése, hogy ténylegesen játszottál.` } },
      { type: 'actions', elements: [
        { type: 'button', style: 'primary', action_id: 'qa_open_form', value: d.assignmentId, text: { type: 'plain_text', text: 'Értékelés kitöltése' } },
        { type: 'button', action_id: 'qa_open_app', text: { type: 'plain_text', text: 'Tesztfeladat megnyitása' }, url: `${d.appUrl}/teszteles/${d.assignmentId}` },
      ] },
      { type: 'context', elements: [{ type: 'mrkdwn', text: 'A kulcsot és a buildet az appban, belépve éred el (ide nem kerül). A beküldött értékelés utólag nem módosítható.' }] },
    ],
  };
}

/** Visszaigazolás a threadbe: QA-átlag, 2 erősség és 2 fejlesztendő dimenzió (a pontokból számolva, nem kitalálva). */
export function confirmation(r: Record<DimKey, number> & { critical: boolean }) {
  const score = qaScore(r);
  const sorted = [...DIMENSIONS].sort((a, b) => r[b.key] - r[a.key]);
  const top = sorted.slice(0, 2).map((d) => `${d.label} (${r[d.key]})`).join(', ');
  const low = sorted.slice(-2).reverse().map((d) => `${d.label} (${r[d.key]})`).join(', ');
  const avg = Math.round((score / 10) * 10) / 10;
  const next = r.critical ? 'Kritikus problémát jeleztél: emberi átnézés és valószínűleg újrateszt következik.' : 'Következő lépés: a csapat átnézi az értékelést.';
  const text = `Értékelés rögzítve. QA-átlag: ${String(avg).replace('.', ',')}/10 (${score}/100 – tájékoztató, nem a teljes kiadói pontszám).\nLegerősebb: ${top}.\nFejlesztendő: ${low}.\n${next}`;
  return { text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: esc(text) } }] };
}

export function reminderMessage(d: { testerSlack: string | null; testerName: string; dueOn: string; overdue: boolean }) {
  const t = d.overdue ? `${mention(d.testerSlack, d.testerName)} A tesztfeladat határideje (${day(d.dueOn)}) lejárt. Ha akadály van, írd meg ide.`
    : `${mention(d.testerSlack, d.testerName)} Emlékeztető: a tesztfeladat határideje ${day(d.dueOn)}.`;
  return { text: t, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }] };
}

export function noteAck(d: { testerSlack: string | null; testerName: string }) {
  const t = `${mention(d.testerSlack, d.testerName)} Köszönjük, a megjegyzésedet rögzítettük a feladathoz. A hét pontot és a kötelező adatokat az „Értékelés kitöltése” gombbal add meg – a pontokat helyetted nem töltjük ki.`;
  return { text: t, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }] };
}

export function testMessage() {
  const t = 'Arctavia Desk – Slack próbaüzenet. Ha ezt látod, a bot ebbe a csatornába tud írni.';
  return { text: t, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }] };
}

// ---------------------------------------------------------------------------------------------
// Értékelő modal (views.open) – két lépés: űrlap → előnézet (push) → végleges beküldés
// ---------------------------------------------------------------------------------------------
export type FormDraft = Partial<Record<DimKey, number>> & { strengths?: string; weaknesses?: string; bugs?: string; suggestions?: string; overall?: string;
  device?: string; playtimeMin?: number; build?: string; testedOn?: string; critical?: boolean; confirmed?: boolean };
const TEXTS = [['strengths', 'Erősségek', false], ['weaknesses', 'Gyengeségek', false], ['bugs', 'Hibák (lépésről lépésre)', false], ['suggestions', 'Javaslatok', false], ['overall', 'Összbenyomás', true]] as const;
const opt = (n: number) => ({ text: { type: 'plain_text', text: String(n) }, value: String(n) });

export function formModal(a: { assignmentId: string; gameName: string; build: string; platform: string; today: string }, draft: FormDraft = {}) {
  const blocks: unknown[] = [
    { type: 'context', elements: [{ type: 'mrkdwn', text: 'Mind a 7 pont kötelező (1 = nagyon gyenge, 5 = átlagos, 10 = kivételes). A következő lépésben előnézetet kapsz, csak ott küldöd be véglegesen.' }] },
  ];
  for (const d of DIMENSIONS) {
    const v = draft[d.key];
    blocks.push({ type: 'input', block_id: d.key, label: { type: 'plain_text', text: d.label },
      element: { type: 'static_select', action_id: 'v', placeholder: { type: 'plain_text', text: '1–10' }, options: Array.from({ length: 10 }, (_, i) => opt(i + 1)), ...(v ? { initial_option: opt(v) } : {}) } });
  }
  for (const [k, label, req] of TEXTS) {
    blocks.push({ type: 'input', block_id: k, optional: !req, label: { type: 'plain_text', text: label },
      element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 3000, ...(draft[k] ? { initial_value: draft[k] } : {}) } });
  }
  blocks.push(
    { type: 'input', block_id: 'device', label: { type: 'plain_text', text: 'Eszköz (headset / platform)' }, element: { type: 'plain_text_input', action_id: 'v', max_length: 120, initial_value: draft.device ?? a.platform ?? '' } },
    { type: 'input', block_id: 'playtimeMin', label: { type: 'plain_text', text: 'Játékidő (perc)' }, element: { type: 'number_input', action_id: 'v', is_decimal_allowed: false, min_value: '1', max_value: '10000', ...(draft.playtimeMin ? { initial_value: String(draft.playtimeMin) } : {}) } },
    { type: 'input', block_id: 'build', label: { type: 'plain_text', text: 'Tesztelt build' }, element: { type: 'plain_text_input', action_id: 'v', max_length: 120, initial_value: draft.build ?? a.build ?? '' } },
    { type: 'input', block_id: 'testedOn', label: { type: 'plain_text', text: 'Teszt dátuma' }, element: { type: 'datepicker', action_id: 'v', initial_date: draft.testedOn ?? a.today } },
    { type: 'input', block_id: 'flags', optional: true, label: { type: 'plain_text', text: 'Jelölések' }, element: { type: 'checkboxes', action_id: 'v',
      options: [{ text: { type: 'plain_text', text: 'Kritikus probléma (összeomlás, játszhatatlan, rosszullét / komfort)' }, value: 'critical' },
        { text: { type: 'plain_text', text: 'Megerősítem, hogy ténylegesen játszottam a játékkal' }, value: 'confirmed' }],
      // a „ténylegesen játszottam” megerősítést piszkozatból sem töltjük ki előre – mindig újra kell jelölni
      ...(draft.critical ? { initial_options: [{ text: { type: 'plain_text', text: 'Kritikus probléma (összeomlás, játszhatatlan, rosszullét / komfort)' }, value: 'critical' }] } : {}) } },
  );
  return {
    type: 'modal', callback_id: 'qa_form', private_metadata: a.assignmentId,
    title: { type: 'plain_text', text: 'Játékteszt értékelés' }, submit: { type: 'plain_text', text: 'Előnézet' }, close: { type: 'plain_text', text: 'Mégse' },
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `*${esc(a.gameName)}*` } }, ...blocks],
  };
}

type StateValues = Record<string, Record<string, { type: string; value?: string | null; selected_option?: { value: string } | null; selected_date?: string | null; selected_options?: { value: string }[] }>>;
/** A modal állapotából piszkozat (csak a beírt értékek – semmit nem egészít ki). */
export function draftFromState(values: StateValues): FormDraft {
  const g = (b: string) => values[b]?.v;
  const out: FormDraft = {};
  for (const d of DIMENSIONS) { const v = Number(g(d.key)?.selected_option?.value); if (Number.isInteger(v) && v >= 1 && v <= 10) out[d.key] = v; }
  for (const [k] of TEXTS) { const v = g(k)?.value; if (v) out[k] = v; }
  const dev = g('device')?.value; if (dev) out.device = dev;
  const pt = Number(g('playtimeMin')?.value); if (Number.isFinite(pt) && pt > 0) out.playtimeMin = Math.round(pt);
  const b = g('build')?.value; if (b) out.build = b;
  const dt = g('testedOn')?.selected_date; if (dt) out.testedOn = dt;
  const flags = (g('flags')?.selected_options ?? []).map((o) => o.value);
  out.critical = flags.includes('critical');
  out.confirmed = flags.includes('confirmed');
  return out;
}

export function previewModal(a: { assignmentId: string; gameName: string; version: string }, d: Required<FormDraft>) {
  const lines = [
    ...DIMENSIONS.map((x) => `${x.label}: *${d[x.key]}*`),
    `QA-átlag: *${qaScore(d as Record<DimKey, number>)}/100*`,
    ...TEXTS.filter(([k]) => d[k]).map(([k, l]) => `*${l}:* ${esc(String(d[k]).slice(0, 400))}${String(d[k]).length > 400 ? '…' : ''}`),
    `Eszköz: ${esc(d.device)} · Játékidő: ${d.playtimeMin} perc · Build: ${esc(d.build)} · Dátum: ${d.testedOn}`,
    d.critical ? ':warning: Kritikus problémát jelöltél.' : '',
  ].filter(Boolean);
  return {
    type: 'modal', callback_id: 'qa_preview', private_metadata: `${a.assignmentId}|${a.version}`,
    title: { type: 'plain_text', text: 'Előnézet' }, submit: { type: 'plain_text', text: 'Végleges beküldés' }, close: { type: 'plain_text', text: 'Vissza' },
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `*${esc(a.gameName)}* – ellenőrizd. Beküldés után nem módosítható.` } },
      { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n').slice(0, 2900) } },
    ],
  };
}
