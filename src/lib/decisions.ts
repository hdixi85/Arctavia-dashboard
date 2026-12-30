import { cache } from 'react';
import { q } from './db';
import { autoWaiting, type AutoBlock } from './autonomy';
import { topicOf, type WaitingTopic } from './waiting-topics';

/**
 * Döntési kártya (Dani 2026-12-17: „legyen ott, miért nekem kell válaszolni, és 1-2 szóban mit válaszolnál – pl. elutasítanám, mert …,
 * vagy folytatnám, mert van benne potenciál”; „a döntésre várnál csak 1 van, a válaszra várnál 4”).
 *  - Döntésre vár = minden levelezés, amelynek kész tervezete NEM megy ki magától (ugyanaz az autoBlockReasons dönt, mint a küldésről),
 *    plusz a projekt-döntések. Ami csak a várakozási idő miatt áll, küldés alatt van vagy AI-feldolgozásra vár, az nem emberi döntés.
 *  - „Miért te?”: a Claude rövid indoklása (humanReason), ha nincs, az app okai röviden.
 *  - „Javaslatom”: a Claude javaslata (proposal: action + why); ha még nincs, a Claude „javasolt teendő” szövegének eleje.
 */
export const PROPOSAL_ACTIONS = ['elutasit', 'folytat', 'infot_ker', 'koszon', 'egyeb'] as const;
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];
export const ACTION_LABEL: Record<ProposalAction, string> = {
  elutasit: 'Elutasítanám', folytat: 'Folytatnám', infot_ker: 'Infót kérnék', koszon: 'Megköszönném', egyeb: 'Javaslatom',
};

/** Az app okai röviden (a kártyára). A teljes szöveg: AUTO_BLOCK_LABEL. */
export const BLOCK_SHORT: Record<AutoBlock, string> = {
  nincs_tema: 'Nem rutin levél',
  tema_ki: 'Ez a téma nincs önállóra kapcsolva',
  kockazat: 'Kockázatos téma (jogi / pénzügyi / vállalás)',
  jogi: 'Szerződés, NDA vagy jogok',
  penzugy: 'Pénzügy',
  hatarido: 'Döntési határidő',
  ai_hiba: 'Tartalék szöveg (AI-hiba)',
  kezi: 'Kézzel írt / átírt tervezet',
  nem_kell_valasz: '„Nem kell válasz” javaslat',
  ai_var: 'AI-feldolgozásra vár',
  futo_projekt: 'Futó tárgyalás',
  coach: 'Átírás folyamatban („Mit változtassak?”)',
  coach_nincs: 'Átírást kértél, de nem készült új változat',
  teszt_level: 'A teszt utáni leveled még nem ment ki',
  mar_nem_kell: '„Nem kell” döntés után nem elutasító levél',
  leiratkozas: 'Leiratkozást kérhetett – előbb döntsd el',
  spam_gyanu: 'Spam-gyanú',
  szabaly_utkozes: 'Két szabály ellentmond egymásnak',
  lezaras_feltetel: 'Lezárás – a feltételei nem teljesülnek',
  nincs_elutasitasi_alap: 'Elutasítás, de az első szűrés nem bukott el biztosan',
  folytatas_feltetel: 'Már tesztelt játék, „Kell” döntés vagy ígéret a válaszban – te döntesz',
  build_elobb_feltetel: 'Van Steam- / Quest-build, vagy már kétszer kértük – te döntesz',
  build_kiprobalatlan: 'A buildet még senki nem próbálta ki',
  pont_var: 'Pontozásra vár',
  pont_regi: 'Újrapontozásra vár',
  visszanyitva: 'Kézzel visszanyitott levelezés',
  qa_feltetel: 'Tesztelés utáni visszajelzés – kritikus hiba, eltérés, jogi / pénz vagy „Kell”',
  qa_nem_kell: 'A levél „folytatjuk”, de az app „Nem kell”-t javasol – előbb döntsd el',
  proaktiv: 'Emlékeztető a megkeresésünkre – te küldöd el',
  mar_megprobalta: 'Magától nem sikerült kiküldeni',
  kuldes_folyamatban: 'Küldés folyamatban',
  kuldes_sikertelen: 'A küldés nem sikerült – újrapróbálás kell',
  kulcs_hibas: 'Nem működik a kapott kulcs – újat kérünk',
  belso_tovabbitas: 'Továbbítottad a csapatnak – te küldöd el',
  quest_pcs: 'PC-s játék, de a levél Quest-buildet kér',
  huzas_tovabb: 'Továbbvitted, de a kész levél elutasítás – írd át',
  huzas_elutasit: 'Már elutasítottad – a levél a döntésed szerint megy ki',
  varakozas: 'Hamarosan magától kimegy',
};
/** Ezek nem emberi döntést jelentenek: a tervezet magától kimegy / épp megy / a Claude még dolgozik rajta. */
const TRANSIENT = new Set<AutoBlock>(['varakozas', 'kuldes_folyamatban', 'ai_var', 'pont_var', 'pont_regi']);
/** Húzással már elutasított játék (2026-12-25): a döntés megvan, a levél a 10 perc után megy ki – nem kérdezzük meg újra. */
const decided = (w: { reasons: { code: AutoBlock }[] }) => w.reasons.some((r) => r.code === 'huzas_elutasit');
/** Ezek nem „miért te” okok, csak a kép teljességéhez – a rövid indoklásból kimaradnak, ha van más ok. */
const MINOR = new Set<AutoBlock>(['tema_ki', 'mar_megprobalta']);

export type DecisionInfo = {
  threadId: string; draftId: string;
  /** „Miért te?” – egy rövid sor */
  why: string;
  /** „Javaslatom” – a Claude javaslata (label: 1-2 szó, why: rövid ok) */
  proposal: { label: string; why: string } | null;
  risky: boolean;
  /** téma – ez dönti el, kinél vár (waiting-topics.ts) */
  topic: WaitingTopic;
};

type Stored = { action: ProposalAction; why: string; humanReason: string; messageId: string | null };

/** A levelezés összes levelének szövege – a javaslatban szám csak innen lehet (különben „…”). */
async function threadText(threadId: string): Promise<string> {
  const r = await q<{ t: string }>(`SELECT coalesce(subject, '') || ' ' || coalesce(body_text, '') AS t FROM mail_messages WHERE thread_id = $1`, [threadId]);
  return r.map((x) => x.t).join('\n');
}
const NUM = /\d+(?:[.,\s ]\d{3})*(?:[.,]\d+)?/g;
/** Szám csak akkor maradhat, ha a levelezésben is szerepel (az elválasztó – szóköz, pont, vessző – nem számít); különben „…”. */
export const keepNumbers = (s: string, src: string) => {
  const known = new Set((src.match(NUM) ?? []).map((m) => m.replace(/\D/g, '')));
  return s.replace(NUM, (m) => (known.has(m.replace(/\D/g, '')) ? m : '…'));
};

export async function storeProposal(threadId: string, p: { action: ProposalAction; why: string; humanReason?: string } | null) {
  if (!p) { await q(`UPDATE mail_threads SET ai_proposal = NULL WHERE id = $1`, [threadId]); return; }
  const src = await threadText(threadId);
  const v = { action: p.action, why: keepNumbers(p.why, src).slice(0, 120), humanReason: keepNumbers(p.humanReason ?? '', src).slice(0, 140) };
  await q(`UPDATE mail_threads SET ai_proposal = jsonb_build_object('action', $2::text, 'why', $3::text, 'humanReason', $4::text, 'messageId', last_inbound_id::text, 'at', now())
    WHERE id = $1`, [threadId, v.action, v.why, v.humanReason]);
}

/** Minden levelezés, ahol a kész tervezet nem megy ki magától – ember dönt. Kulcs: threadId. (Egy oldalbetöltésen belül egyszer számol – QA 2026-12-19.) */
export const humanDecisions = cache(humanDecisionsRaw);
async function humanDecisionsRaw(): Promise<Map<string, DecisionInfo>> {
  const waiting = (await autoWaiting()).filter((w) => w.reasons.length > 0 && w.reasons.some((r) => !TRANSIENT.has(r.code)) && !decided(w));
  const out = new Map<string, DecisionInfo>();
  if (!waiting.length) return out;
  const extra = await q<{ id: string; draft_id: string; risky: boolean; proposal: Stored | null; fresh: boolean; suggested: string | null;
    mail_kind: string | null; is_pitch: boolean; has_game: boolean; project_kind: string | null }>(`SELECT t.id, t.mail_kind, coalesce(t.is_pitch, false) AS is_pitch, t.game_id IS NOT NULL AS has_game,
      (SELECT p.kind FROM projects p WHERE p.id = t.project_id AND p.deleted_at IS NULL AND p.status = 'aktiv') AS project_kind,
      (SELECT d.id FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' ORDER BY d.updated_at DESC LIMIT 1) AS draft_id,
      coalesce((SELECT cardinality(d.risk_flags) > 0 FROM drafts d WHERE d.thread_id = t.id AND d.status = 'aktiv' ORDER BY d.updated_at DESC LIMIT 1), false) AS risky,
      t.ai_proposal AS proposal, (t.ai_proposal->>'messageId') IS NOT DISTINCT FROM t.last_inbound_id::text AS fresh,
      (SELECT b.data->>'suggestedAction' FROM briefing_items b WHERE b.thread_id = t.id ORDER BY b.created_at DESC LIMIT 1) AS suggested
    FROM mail_threads t WHERE t.id = ANY($1)`, [waiting.map((w) => w.threadId)]);
  const byId = new Map(extra.map((e) => [e.id, e]));
  for (const w of waiting) {
    const e = byId.get(w.threadId);
    if (!e?.draft_id) continue;
    const codes = w.reasons.map((r) => r.code).filter((c) => !TRANSIENT.has(c));
    const main = codes.filter((c) => !MINOR.has(c));
    const p = e.fresh ? e.proposal : null;
    const why = p?.humanReason?.trim() || (main.length ? main : codes).map((c) => BLOCK_SHORT[c]).join(' · ');
    const proposal = p ? { label: ACTION_LABEL[p.action] ?? ACTION_LABEL.egyeb, why: p.why }
      : e.suggested ? { label: ACTION_LABEL.egyeb, why: shorten(e.suggested, 140) } : null;
    out.set(w.threadId, { threadId: w.threadId, draftId: e.draft_id, why, proposal, risky: e.risky,
      topic: topicOf({ codes, category: w.category, mailKind: e.mail_kind, isPitch: e.is_pitch, hasGame: e.has_game, projectKind: e.project_kind }) });
  }
  return out;
}

const shorten = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return (end > n * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…');
};

/**
 * Dani 2026-12-20 („az első kettő levél is ugyanúgy nézzen ki”): a Ma oldalon a magától kimenő / még feldolgozás alatt álló levelezés is
 * ugyanazt a kártyát kapja – a „Miért te?” helyén az, hogy miért nem kell döntenie. Ez NEM döntés: a számlálókba (Döntésre vár) nem kerül bele.
 */
export type AutoNote = { why: string };
export const autoNotes = cache(autoNotesRaw);
async function autoNotesRaw(now = new Date()): Promise<Map<string, AutoNote>> {
  const out = new Map<string, AutoNote>();
  for (const w of await autoWaiting()) {
    if (decided(w)) { out.set(w.threadId, { why: 'Nem kell döntened – már elutasítottad; a levél a döntésed szerint megy ki (visszavonás: Kiemelt lehetőségek → Összes játék).' }); continue; }
    if (!w.reasons.length || !w.reasons.every((r) => TRANSIENT.has(r.code))) continue;
    const codes = new Set(w.reasons.map((r) => r.code));
    const cat = w.categoryLabel ? ` (${w.categoryLabel})` : '';
    let why: string;
    if (codes.has('kuldes_folyamatban')) why = 'Nem kell döntened – épp most megy ki.';
    else if (codes.has('ai_var')) why = 'Még nem kell döntened – a Claude még dolgozik rajta.';
    else if (codes.has('pont_var')) why = 'Még nem kell döntened – a Claude előbb pontozza a játékot, utána dől el, kimehet-e magától.';
    else if (codes.has('pont_regi')) why = 'Még nem kell döntened – a Claude előbb újraszámolja a játék pontját, utána dől el, kimehet-e magától.';
    else {
      const min = w.sendAt ? Math.ceil((new Date(w.sendAt).getTime() - now.getTime()) / 60_000) : 0;
      why = min > 0 ? `Nem kell döntened – kb. ${min} perc múlva magától kimegy${cat}.` : `Nem kell döntened – hamarosan magától kimegy${cat}.`;
    }
    out.set(w.threadId, { why });
  }
  return out;
}
