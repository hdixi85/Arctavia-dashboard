import { madeForText } from '../made-for';
import { looksLikePromo, PROMO_HINT } from '../qa-code-hint';
import { AUTO_BRIEF, AUTO_BRIEF_OLD, DIMENSIONS, isPoint, qaScore, SCALE, STORY, type DimKey } from '../qa-dims';
import { QUESTIONS } from '../qa-thread-parse';

/**
 * Slack-üzenetek és -űrlapok (Block Kit) – tiszta függvények.
 * A QA-csatornába NEM kerül: nyers kulcs, pénzügyi adat, tárgyalás, privát e-mail, Publisher Score, build/demó link
 * (az lehet bizalmas – a kijelölt tesztelő a „Kulcs / build lekérése” gombbal privátban, ill. az appban, belépve látja).
 * Csak ellenőrzött bolti link és a játék videója mehet: a bolt trailere, ennek híján a fejlesztő YouTube / Vimeo linkje (Dani 2026-12-23).
 */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STATUS: Record<string, string> = { assigned: 'tesztelésre vár', in_progress: 'tesztelés folyamatban', submitted: 'értékelés beküldve – átnézésre vár', reviewed: 'átnézve', retest_required: 'újrateszt kell', cancelled: 'visszavonva' };
const day = (s: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s + 'T12:00:00Z'));
const mention = (slackUser: string | null, name: string) => (slackUser && /^[UW][A-Z0-9]{2,}$/.test(slackUser) ? `<@${slackUser}>` : esc(name));

export type MainData = { assignmentId: string; gameName: string; storeUrl: string | null; platform: string; build: string; genre: string; dueOn: string; status: string;
  testerName: string; testerSlack: string | null; appUrl: string; retest: boolean;
  /** mire készült a játék (Quest, PC VR, PC…); null = nem tudjuk */
  madeFor?: string | null;
  /** a játék hivatalos bolti leírása (a levelezésből semmi nem kerül ide) */
  description?: string | null;
  /** a kiosztó saját szavai: mit nézzen a tesztelő (1–3 mondat); az általános szöveg kimarad */
  blurb?: string;
  /** hol tart a fejlesztés (a játék adatlapjáról: megjelent / hamarosan / early access / prototípus, demó) */
  devStage?: string;
  /** a bolti trailer, ennek híján a fejlesztő levelében kapott YouTube / Vimeo link (Dani 2026-12-23) */
  videoUrl?: string | null; videoFrom?: 'bolt' | 'fejleszto' | null;
  /** van-e lekérhető kulcs vagy build-link (a gomb csak ekkor jelenik meg) */
  hasAccess?: boolean };

/** Rövid leírás: legfeljebb 3 mondat, 400 karakter – a Slackbe nem kerül hosszú szöveg. */
export function shortBlurb(s: string): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [t];
  const out = sentences.slice(0, 3).join('').trim();
  return out.length > 400 ? out.slice(0, 399).trimEnd() + '…' : out;
}
const safeUrl = (u: string | null | undefined) => (u && /^https:\/\/[^\s<>|]+$/.test(u) ? u : null);

export function mainMessage(d: MainData) {
  const blurb = [AUTO_BRIEF, AUTO_BRIEF_OLD].includes(d.blurb?.trim() ?? '') ? '' : shortBlurb(d.blurb ?? '');
  const about = shortBlurb(d.description ?? '');
  const video = safeUrl(d.videoUrl);
  const lines = [
    `*Erre készült: ${esc(madeForText(d.madeFor))}*`,
    [d.platform && `Ezen teszteld: ${esc(d.platform)}`, d.build && `Build: ${esc(d.build)}`].filter(Boolean).join(' | '),
    d.genre ? `Műfaj: ${esc(d.genre)}` : '',
    about ? `A játékról: ${esc(about)}` : '',
    blurb ? `Mire figyelj: ${esc(blurb)}` : '',
    d.devStage ? `Hol tart a fejlesztés: ${esc(d.devStage)}` : '',
    d.storeUrl ? `Bolti oldal: <${d.storeUrl}|${esc(d.gameName)}>` : '',
    video ? `Videó: <${video}|${d.videoFrom === 'fejleszto' ? 'a fejlesztő videója' : 'trailer'}>` : 'Videó: nincs videó a játékhoz.',
    d.hasAccess ? `Hozzáférés (build / kulcs): a kijelölt tesztelő a „Kulcs / build lekérése” gombbal kéri le – csak ő látja, és nem marad meg a csatornában. Az appban is elérhető.`
      : `Hozzáférés (build / kulcs): még nincs kiadva – amint megvan, itt megjelenik a „Kulcs / build lekérése” gomb (csak a kijelölt tesztelő látja a kulcsot), és az appban is elérhető.`,
    `Tesztelő: ${mention(d.testerSlack, d.testerName)} | Határidő: ${day(d.dueOn)} | Státusz: *${STATUS[d.status] ?? d.status}*`,
  ].filter(Boolean);
  const title = `${d.retest ? 'Újrateszt' : 'Új játék tesztelésre'}: ${d.gameName}`;
  const open = d.status === 'assigned' || d.status === 'in_progress';
  return {
    text: `${title} – tesztelő: ${d.testerName}, határidő: ${d.dueOn}`,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: title.slice(0, 150) } },
      { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n') } },
      { type: 'actions', elements: [
        ...(d.hasAccess && open ? [{ type: 'button', style: 'primary', action_id: 'qa_get_key', value: d.assignmentId, text: { type: 'plain_text', text: 'Kulcs / build lekérése' } }] : []),
        { type: 'button', action_id: 'qa_open_app', text: { type: 'plain_text', text: 'Tesztfeladat megnyitása' }, url: `${d.appUrl}/teszteles/${d.assignmentId}` },
      ] },
    ],
  };
}

const PLAT: Record<string, string> = { steam: 'Steam', meta_quest: 'Meta Quest', psvr2: 'PS VR2', egyeb: 'Egyéb' };
/** Privát (csak a kattintónak látszó, ideiglenes) válasz a „Kulcs / build lekérése” gombra. A kulcs csak itt, a naplóba / outboxba nem kerül. */
export function accessReply(d: { gameName: string; key: string | null; platform: string | null; expiresOn: string | null; expired: boolean; buildUrl: string | null; build: string; appUrl: string; assignmentId: string; keyId?: string | null; forGame?: string | null }) {
  const lines = [`*${esc(d.gameName)}* – hozzáférés (csak te látod, és nem marad meg a csatornában):`];
  if (d.key) lines.push(`Kulcs${d.platform ? ` (${esc(PLAT[d.platform] ?? d.platform)})` : ''}: \`${esc(d.key)}\`${d.expiresOn ? ` – lejár: ${d.expiresOn}${d.expired ? ' (LEJÁRT – szólj az adminnak)' : ''}` : ''}`);
  if (d.key && d.forGame) lines.push(`Ehhez a játékhoz szól: *${esc(d.forGame)}*`);
  if (d.key && looksLikePromo(d.key, d.platform ?? '')) lines.push(`ℹ️ ${PROMO_HINT}`);
  const url = safeUrl(d.buildUrl) ?? (d.buildUrl && /^http:\/\/[^\s<>|]+$/.test(d.buildUrl) ? d.buildUrl : null);
  if (url) lines.push(`Build${d.build ? ` (${esc(d.build)})` : ''}: <${url}|letöltés / megnyitás>`);
  lines.push(`Később az appban is megtalálod: <${d.appUrl}/teszteles/${d.assignmentId}|tesztfeladat>`);
  const text = lines.join('\n');
  const base = { response_type: 'ephemeral', replace_original: false, unfurl_links: false, unfurl_media: false, text };
  if (!d.key || !d.keyId) return base;
  // Dani 2026-12-27: ha a bolt nem fogadja el a kódot, a tesztelő itt jelzi (a gomb ehhez a kulcshoz tartozik, egy későbbi másikat nem jelöl hibásnak)
  return { ...base, blocks: [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'actions', elements: [{ type: 'button', action_id: 'qa_key_broken', value: `${d.assignmentId}|${d.keyId}`, text: { type: 'plain_text', text: 'Nem működik a kulcs' },
      confirm: { title: { type: 'plain_text', text: 'Nem működik a kulcs?' }, text: { type: 'plain_text', text: 'Másolva is megpróbáltad? (Rövid promóciós kódnál: vásárláskor, a fizetésnél.) Ha igen, félretesszük, és szerzünk másikat.' }, confirm: { type: 'plain_text', text: 'Igen, nem működik' }, deny: { type: 'plain_text', text: 'Mégsem' } } }] },
  ] };
}

export function threadIntro(d: { assignmentId: string; testerSlack: string | null; testerName: string; appUrl: string; story?: boolean }) {
  const line = (from: number, to: number) => QUESTIONS.slice(from, to).map((x, i) => `*${from + i + 1}.* ${x.label} – ${x.ask}`).join('\n');
  return {
    text: 'Kérlek, próbáld ki a játékot, és válaszolj itt a threadben a kérdésekre a sorszámukkal.',
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `${mention(d.testerSlack, d.testerName)} Kérlek, próbáld ki a játékot, és *válaszolj ide, a threadbe*. Minden válasz elé írd oda a kérdés sorszámát, új sorba – például:\n>1. 8\n>2. 7\n>8. Jó a mozgás és a hangok.\nTöbb üzenetben is írhatod.` } },
      { type: 'section', text: { type: 'mrkdwn', text: `*Pontozd 0-tól 10-ig, egész számmal* (${SCALE}):\n${line(0, 7)}${d.story ? `\n${line(17, 18)}` : ''}` } },
      { type: 'section', text: { type: 'mrkdwn', text: `*Írd le röviden:*\n${line(7, 12)}` } },
      { type: 'section', text: { type: 'mrkdwn', text: `*A tesztről:*\n${line(12, 17)}` } },
      { type: 'section', text: { type: 'mrkdwn', text: 'A válaszaidat beírom az értékelő űrlapba. A végén te ellenőrzöd, javítasz, ha kell, és te küldöd be. Ha egyszerűbb, az űrlapot egyben is kitöltheted:' } },
      { type: 'actions', elements: [
        { type: 'button', style: 'primary', action_id: 'qa_open_form', value: d.assignmentId, text: { type: 'plain_text', text: 'Értékelés kitöltése' } },
        { type: 'button', action_id: 'qa_open_app', text: { type: 'plain_text', text: 'Tesztfeladat megnyitása' }, url: `${d.appUrl}/teszteles/${d.assignmentId}` },
      ] },
      { type: 'context', elements: [{ type: 'mrkdwn', text: 'A kulcsot és a buildet a főüzenet „Kulcs / build lekérése” gombjával (csak te látod) vagy az appban, belépve éred el – ide nem kerül. A képernyőképet / videót az appban csatolhatod. A beküldött értékelés utólag nem módosítható.' }] },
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

export type AckData = { assignmentId: string; testerSlack: string | null; testerName: string; appUrl: string; dims: number; score: number | null; missing: { no: number; label: string }[]; complete: boolean; rest: boolean };
/** Visszajelzés a thread-válaszra: mi van meg, mi hiányzik; ha minden megvan, ellenőrzés és beküldés. A pontokat csak a tesztelő szövegéből vesszük. */
export function noteAck(d: AckData) {
  const who = mention(d.testerSlack, d.testerName);
  const got = d.score !== null ? `Mind a 7 pont megvan, a QA-pont most ${d.score}/100.` : `Eddig ${d.dims}/7 pont van meg.`;
  const t = d.complete
    ? `${who} Köszönjük, minden válasz megvan. ${got} Nyisd meg az appban, ellenőrizd, javítsd, ha kell, és küldd be – addig nem végleges.`
    : `${who} Köszönjük, rögzítettem. ${got}\nMég hiányzik: ${d.missing.map((m) => `*${m.no}.* ${m.label}`).join(', ')}.\nVálaszolj ide a sorszámmal. A pontokat helyetted nem töltöm ki.${d.rest ? ' A sorszám nélkül írt részt később olvasom be, és szólok, ha találtam benne választ.' : ''}`;
  return { text: t, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }, { type: 'actions', elements: [
    { type: 'button', ...(d.complete ? { style: 'primary' } : {}), action_id: 'qa_open_app', text: { type: 'plain_text', text: d.complete ? 'Ellenőrzés és beküldés az appban' : 'Megnyitás az appban' }, url: `${d.appUrl}/teszteles/${d.assignmentId}` },
    { type: 'button', action_id: 'qa_open_form', value: d.assignmentId, text: { type: 'plain_text', text: 'Űrlap megnyitása itt' } },
  ] }] };
}

export function testMessage() {
  const t = 'Arctavia Desk – Slack próbaüzenet. Ha ezt látod, a bot ebbe a csatornába tud írni.';
  return { text: t, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }] };
}

// ---------------------------------------------------------------------------------------------
// Értékelő modal (views.open) – két lépés: űrlap → előnézet (push) → végleges beküldés
// ---------------------------------------------------------------------------------------------
export type FormDraft = Partial<Record<DimKey | 's_story', number>> & { strengths?: string; weaknesses?: string; bugs?: string; suggestions?: string; overall?: string;
  device?: string; playtimeMin?: number; build?: string; testedOn?: string; critical?: boolean; confirmed?: boolean };
const TEXTS = [['strengths', 'Erősségek', false], ['weaknesses', 'Gyengeségek', false], ['bugs', 'Hibák (lépésről lépésre)', false], ['suggestions', 'Javaslatok', false], ['overall', 'Összbenyomás', true]] as const;
const opt = (n: number) => ({ text: { type: 'plain_text', text: n === 0 ? '0 – játszhatatlan' : String(n) }, value: String(n) });

export function formModal(a: { assignmentId: string; gameName: string; build: string; platform: string; today: string; story?: boolean }, draft: FormDraft = {}) {
  const blocks: unknown[] = [
    { type: 'context', elements: [{ type: 'mrkdwn', text: `Minden pont kötelező (${SCALE}). A következő lépésben előnézetet kapsz, csak ott küldöd be véglegesen.` }] },
  ];
  for (const d of [...DIMENSIONS, ...(a.story ? [STORY] : [])]) {
    const v = draft[d.key];
    blocks.push({ type: 'input', block_id: d.key, label: { type: 'plain_text', text: d.label },
      element: { type: 'static_select', action_id: 'v', placeholder: { type: 'plain_text', text: '0–10' }, options: Array.from({ length: 11 }, (_, i) => opt(i)), ...(isPoint(v) ? { initial_option: opt(v) } : {}) } });
  }
  for (const [k, label, req] of TEXTS) {
    blocks.push({ type: 'input', block_id: k, optional: !req, label: { type: 'plain_text', text: label },
      element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 3000, ...(draft[k] ? { initial_value: String(draft[k]).slice(0, 3000) } : {}) } });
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
  for (const d of [...DIMENSIONS, STORY]) { const v = g(d.key)?.selected_option?.value; if (v && isPoint(Number(v))) out[d.key] = Number(v); }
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

export function previewModal(a: { assignmentId: string; gameName: string; version: string }, d: Required<Omit<FormDraft, 's_story'>> & { s_story?: number | null }) {
  const lines = [
    ...DIMENSIONS.map((x) => `${x.label}: *${d[x.key]}*`),
    isPoint(d.s_story) ? `${STORY.label}: *${d.s_story}* (külön, az átlagba nem számít)` : '',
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
