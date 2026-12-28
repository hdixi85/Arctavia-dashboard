import { audit } from '../audit';
import { q, q1 } from '../db';
import { ConflictError } from '../errors';
import { maskKeys } from '../keys';
import { guardInventedFigures } from '../ai/guard';
import { incompleteParts } from '../placeholders';
import { approveAndSend, preview } from '../send';
import { updateDraft, threadAction } from '../inbox';
import { createRule } from '../coach';
import { createTask, PRIORITIES, taskPeople, type TaskPriority } from '../tasks';
import { decide, DECISION_LABEL, gateFor, latestScore } from '../publisher-score';
import { decideInboxSpam } from '../spam';
import { addEvent } from '../games';
import { addNote } from '../projects';
import { emailStopped } from '../stops';
import type { Role } from '../permissions';

/**
 * Hangasszisztens 2. lépés – szóbeli végrehajtás (Dani 2026-12-20: „ha döntést hozok szóban mint admin akkor is csinálja meg, ne kelljen
 * utána koppintanom sehova”; „1. Mindent 2. Ok 3. Jó”). TUDATOS ELTÉRÉS a CLAUDE.md biztonsági szabályától és a V1.8 2.1-től – Dani döntése.
 *
 * Biztosítékok (a modell nem tud végrehajtani, csak javasolni):
 *  1) Csak admin. A javaslat-eszközök csak adminnak jelennek meg; a végrehajtás előtt a szerver újra ellenőrzi.
 *  2) Javaslat = pontos tartalom az adatbázisban (`voice_actions`) + a szerver által összerakott felolvasás (levélnél a teljes szöveg).
 *  3) Végrehajtás CSAK ha a következő kimondott mondat egyértelmű „igen” (rövid, igenlő szó, tagadás / „de” nélkül) – ezt a szerver dönti el,
 *     nem a modell. „Nem” → elvetve. Bármi más → a javaslat nem hajtódik végre. 10 perc után lejár.
 *  4) Levél: a meglévő jóváhagyás + küldés útvonalon megy ki (Márk CC, vészleállítás, leiratkozás, kitöltetlen rész, friss szál …),
 *     10 perccel a jóváhagyás után; addig „állítsd le” szóra vagy az appban visszavonható.
 *  5) Új levélszöveg: csak olyan összeg / százalék lehet benne, ami a levelezésben, a régi tervezetben vagy Dani mondataiban elhangzott;
 *     kitöltetlen rész nem lehet benne; a címzett nem változik.
 *  6) Minden lépés naplózva (javaslat, Dani szavai szó szerint, eredmény).
 */
export type ActionKind = 'level' | 'atiras' | 'szabaly' | 'feladat' | 'jegyzet' | 'dontes' | 'lezaras' | 'spam';
export const SEND_DELAY_MIN = 10;
export const PROPOSAL_TTL_MIN = 10;
type Ctx = { userId: string; userName: string; role: Role; conversationId: string; utterances: string[] };
type Json = Record<string, unknown>;

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

// ---------------------------------------------------------------------------------------------
// „Igen” felismerése – determinisztikus, a szerver dönti el (nem a modell)
// ---------------------------------------------------------------------------------------------
const YES = ['igen', 'mehet', 'csinald', 'kuldd', 'kuldjed', 'rendben', 'oke', 'okes', 'ok', 'jovahagyom', 'persze', 'nana', 'jo', 'helyes', 'pontosan', 'hajra', 'aha', 'yes'];
const NO = ['nem', 'ne', 'megse', 'varj', 'stop', 'allj', 'allitsd', 'torold', 'no', 'semmikepp'];
const BUT = ['de', 'viszont', 'hanem', 'csak', 'meg', 'irjad', 'ird', 'modositsd', 'valtoztasd', 'helyett', 'inkabb'];
/** Az „igen” mellett csak ezek a semleges szavak lehetnek. Bármi más („igen, de holnap”, „jó napot”, „oké, és a másik?”) nem jóváhagyás – újra kérdezünk (2026-12-28). */
const FILL = ['akkor', 'kerlek', 'koszonom', 'koszi', 'igy', 'ugy', 'ez', 'hat', 'szuper', 'lesz', 'van', 'el', 'ki', 'a', 'az', 'levelet', 'level', 'please'];
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
/** 'igen' csak rövid, egyértelmű jóváhagyás; 'nem' ha tagadás van benne; minden más 'egyeb' (nem hajtjuk végre). */
export function classifyReply(text: string): 'igen' | 'nem' | 'egyeb' {
  const w = norm(text);
  if (!w.length) return 'egyeb';
  if (w.some((x) => NO.includes(x))) return 'nem';
  if (w.length > 6) return 'egyeb';
  if (w.some((x) => BUT.includes(x))) return 'egyeb';
  return w.some((x) => YES.includes(x)) && w.every((x) => YES.includes(x) || FILL.includes(x)) ? 'igen' : 'egyeb';
}

// ---------------------------------------------------------------------------------------------
// Javaslat-eszközök (csak admin) – a modell ezekkel tesz javaslatot; végrehajtani nem tud
// ---------------------------------------------------------------------------------------------
const ID_PROP = { type: 'string', description: 'A levelezés azonosítója (a listákból / keresésből, „id”)' };
export const ACTION_TOOLS = [
  { name: 'javaslat_level_kuldes', description: 'Javaslat: egy levelezés választervének elküldése (ha Dani azt mondja, küldd el). Ha Dani változtatást is kért, az „uj_szoveg” a TELJES új levélszöveg (a levelezés nyelvén). A rendszer felolvassa a címzettet és a teljes szöveget, és csak Dani „igen”-jére küldi el, 10 perc késleltetéssel.',
    input_schema: { type: 'object', properties: { levelezes_id: ID_PROP, uj_szoveg: { type: 'string', maxLength: 8000 } }, required: ['levelezes_id'], additionalProperties: false } },
  { name: 'javaslat_tervezet_atiras', description: 'Javaslat: a választerv átírása (küldés nélkül). „uj_szoveg” = a TELJES új levélszöveg a levelezés nyelvén. Összeget, százalékot, dátumot csak akkor írj bele, ha Dani mondta, vagy a levelezésben szerepel.',
    input_schema: { type: 'object', properties: { levelezes_id: ID_PROP, uj_szoveg: { type: 'string', minLength: 10, maxLength: 8000 } }, required: ['levelezes_id', 'uj_szoveg'], additionalProperties: false } },
  { name: 'javaslat_szabaly', description: 'Javaslat: új közös válaszszabály („mostantól…”, „mindig…”, „soha…”). Jóváhagyás után azonnal aktív. „hatokor”: melyik levelekre (üres = minden levélre).',
    input_schema: { type: 'object', properties: { szabaly: { type: 'string', minLength: 5, maxLength: 500 }, hatokor: { type: 'string', maxLength: 200 } }, required: ['szabaly'], additionalProperties: false } },
  { name: 'javaslat_feladat', description: 'Javaslat: új feladat a közös feladatkezelőbe. „felelos”: név (pl. Dani, Márk) – csak ha Dani mondta; „hatarido”: ÉÉÉÉ-HH-NN, csak ha Dani mondta.',
    input_schema: { type: 'object', properties: { cim: { type: 'string', minLength: 2, maxLength: 300 }, indok: { type: 'string', maxLength: 1000 }, felelos: { type: 'string', maxLength: 100 },
      hatarido: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, prioritas: { type: 'string', enum: ['magas', 'kozepes', 'alacsony'] } }, required: ['cim'], additionalProperties: false } },
  { name: 'javaslat_jegyzet', description: 'Javaslat: jegyzet egy játék vagy egy projekt adatlapjára (pontosan az egyik: „jatek” vagy „projekt” – a neve).',
    input_schema: { type: 'object', properties: { jatek: { type: 'string', maxLength: 100 }, projekt: { type: 'string', maxLength: 100 }, szoveg: { type: 'string', minLength: 2, maxLength: 1500 } }, required: ['szoveg'], additionalProperties: false } },
  { name: 'javaslat_dontes', description: 'Javaslat: Publisher Score döntés egy játék-levelezésnél: „kell” (elvi jóváhagyás), „nem_kell”, „tovabbi_adat”. Az indok Dani szavaiból.',
    input_schema: { type: 'object', properties: { levelezes_id: ID_PROP, dontes: { type: 'string', enum: ['kell', 'nem_kell', 'tovabbi_adat'] }, indok: { type: 'string', maxLength: 500 } }, required: ['levelezes_id', 'dontes'], additionalProperties: false } },
  { name: 'javaslat_lezaras', description: 'Javaslat: levelezés lezárása – „nem_igenyel” (nem kell rá válasz, eltűnik a listáról, olvasott lesz) vagy „spam” (spamnek jelöli, lekerül a válaszra várók közül; a Gmailből semmi nem törlődik).',
    input_schema: { type: 'object', properties: { levelezes_id: ID_PROP, mod: { type: 'string', enum: ['nem_igenyel', 'spam'] } }, required: ['levelezes_id', 'mod'], additionalProperties: false } },
  { name: 'kuldes_visszavonasa', description: 'AZONNAL visszavonja a várakozó (még ki nem ment) szóban jóváhagyott leveleket – ha Dani azt mondja: „állítsd le”, „ne küldd el mégse”. Megerősítés nem kell.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false } },
];
export const MEMORY_TOOL = { name: 'megjegyzes', description: 'Megjegyez valamit a felhasználóról / a munkájáról a későbbi beszélgetésekhez (pl. kéréseit, hogyan szereti a választ, kik a fontos partnerek). Csak ha kifejezetten kéri („jegyezd meg…”), vagy tartós, egyértelmű preferenciát mond. Nem üzleti művelet, nem szabály.',
  input_schema: { type: 'object', properties: { szoveg: { type: 'string', minLength: 3, maxLength: 500 } }, required: ['szoveg'], additionalProperties: false } };

type Thread = { id: string; subject: string; topic: string; partner: string; hidden: boolean; internal: boolean; game_id: string | null };
async function thread(id: unknown): Promise<Thread> {
  if (!isUuid(id)) throw new ConflictError('BAD_INPUT', 'Érvénytelen levelezés-azonosító.');
  const t = await q1<Thread>(`SELECT t.id, t.subject, t.topic, coalesce(nullif(m.from_name, ''), m.from_addr, '') AS partner, t.hidden_at IS NOT NULL AS hidden, t.internal, t.game_id
    FROM mail_threads t LEFT JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [id]);
  if (!t || t.hidden || t.internal) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levelezés.');
  return t;
}
const title = (t: Thread) => `${t.topic || t.subject}${t.partner ? ` (${t.partner})` : ''}`;

/** A levél új szövegének ellenőrzése: teljes legyen, és ne legyen benne kitalált összeg / százalék. */
async function checkBody(threadId: string, oldBody: string, body: string, ctx: Ctx) {
  const ph = incompleteParts(body);
  if (ph.length) throw new ConflictError('INCOMPLETE', `A szövegben kitöltetlen rész maradt (${ph.join(', ')}) – így nem küldhető.`);
  const msgs = await q<{ body_text: string; subject: string }>(`SELECT body_text, subject FROM mail_messages WHERE thread_id = $1`, [threadId]);
  const g = guardInventedFigures(body, [oldBody, ...msgs.map((m) => m.body_text + ' ' + m.subject), ...ctx.utterances], 'en');
  if (g.replaced.length) throw new ConflictError('INVENTED', `Ezt a számot nem mondtad, és a levelezésben sincs: ${g.replaced.join(', ')}. Mondd meg pontosan, mi legyen benne.`);
}

async function activeDraft(threadId: string) {
  const d = await q1<{ id: string; version: number; body: string; to_addrs: string[]; cc_addrs: string[]; reply_all: boolean; bcc_on: boolean }>(
    `SELECT id, version, body, to_addrs, cc_addrs, reply_all, bcc_on FROM drafts WHERE thread_id = $1 AND status = 'aktiv' ORDER BY created_at DESC LIMIT 1`, [threadId]);
  if (!d) throw new ConflictError('NO_DRAFT', 'Ehhez a levelezéshez nincs választerv. Mondd el, mit írjak, és átírom – vagy az appban kérj tervezetet.');
  return d;
}

/** Javaslat létrehozása: ellenőriz, felolvasást készít, elmenti. Hibánál ConflictError (a modell kimondja az okát). */
export async function propose(name: string, a: Json, ctx: Ctx): Promise<{ id: string; readback: string; kind: ActionKind }> {
  if (ctx.role !== 'admin') throw new ConflictError('FORBIDDEN', 'Szóbeli végrehajtást csak admin kérhet.');
  let kind: ActionKind, payload: Json, readback: string;
  switch (name) {
    case 'javaslat_level_kuldes':
    case 'javaslat_tervezet_atiras': {
      const t = await thread(a.levelezes_id);
      const d = await activeDraft(t.id);
      const newBody = str(a.uj_szoveg, 8000);
      if (name === 'javaslat_tervezet_atiras' && newBody.length < 10) throw new ConflictError('BAD_INPUT', 'Hiányzik az új szöveg.');
      if (newBody) await checkBody(t.id, d.body, newBody, ctx);
      const pv = await preview(d.id);
      if (!pv) throw new ConflictError('NO_DRAFT', 'A tervezet nem található.');
      if (pv.optedOut.length) throw new ConflictError('OPTED_OUT', `Leiratkozott címzett (${pv.optedOut.join(', ')}) – ezt csak az appban, külön megerősítéssel lehet.`);
      const body = newBody || d.body;
      if (name === 'javaslat_level_kuldes') {
        if (pv.problems.length) throw new ConflictError('CONFIG', pv.problems.map((p) => p.message).join(' '));
        const blockers = newBody ? pv.blockers.filter((b) => !/szövegben|Üres a levél/.test(b)) : pv.blockers;
        if (blockers.length) throw new ConflictError('BLOCKED', blockers.join(' '));
        if (pv.individualReasons.includes('frissult_szal')) throw new ConflictError('THREAD_UPDATED', 'A levelezésbe azóta új levél jött – előbb frissüljön a tervezet.');
        kind = 'level';
        payload = { threadId: t.id, draftId: d.id, version: d.version, expectedLastMessageId: pv.expectedLastMessageId, newBody: newBody || null };
        readback = `Levél elküldése: ${title(t)}. Címzett: ${pv.to.join(', ')}.${pv.cc.length ? ` Másolat: ${pv.cc.join(', ')}.` : ''}${pv.bcc.length ? ` Titkos másolat: ${pv.bcc.join(', ')}.` : ''}`
          + `${newBody ? ' Az átírt szöveg:' : ' A szöveg:'} ${maskKeys(body)}\nHa jóváhagyod, ${SEND_DELAY_MIN} perc múlva megy ki; addig visszavonhatod.`;
      } else {
        kind = 'atiras';
        payload = { threadId: t.id, draftId: d.id, version: d.version, newBody };
        readback = `A választerv átírása (küldés nélkül): ${title(t)}. Az új szöveg: ${maskKeys(newBody)}`;
      }
      break;
    }
    case 'javaslat_szabaly': {
      const text = str(a.szabaly, 500);
      if (text.length < 5) throw new ConflictError('BAD_INPUT', 'Túl rövid szabály.');
      const scope = str(a.hatokor, 200);
      kind = 'szabaly'; payload = { text, scope };
      readback = `Új közös válaszszabály, azonnal aktív: „${text}”. Hatókör: ${scope || 'minden levél'}.`;
      break;
    }
    case 'javaslat_feladat': {
      const cim = str(a.cim, 300);
      if (cim.length < 2) throw new ConflictError('BAD_INPUT', 'Hiányzik a feladat címe.');
      let ownerId: string | null = null, ownerName = '';
      const who = str(a.felelos, 100).toLowerCase();
      if (who) {
        const hit = (await taskPeople()).filter((x) => x.name.toLowerCase().includes(who) || who.includes(x.name.toLowerCase().split(' ')[0]));
        if (hit.length !== 1) throw new ConflictError('OWNER', hit.length ? `Több ilyen nevű felhasználó van: ${hit.map((h) => h.name).join(', ')}.` : `Nincs „${a.felelos}” nevű aktív felhasználó.`);
        ownerId = hit[0].id; ownerName = hit[0].name;
      }
      const due = typeof a.hatarido === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.hatarido) ? a.hatarido : null;
      const prio: TaskPriority = (PRIORITIES as readonly string[]).includes(String(a.prioritas)) ? (a.prioritas as TaskPriority) : 'kozepes';
      kind = 'feladat'; payload = { title: cim, reason: str(a.indok, 1000), ownerId, due, priority: prio };
      readback = `Új feladat: „${cim}”.${ownerName ? ` Felelős: ${ownerName}.` : ' Felelős nélkül.'}${due ? ` Határidő: ${due}.` : ''} Prioritás: ${prio === 'magas' ? 'magas' : prio === 'alacsony' ? 'alacsony' : 'közepes'}.`;
      break;
    }
    case 'javaslat_jegyzet': {
      const text = str(a.szoveg, 1500);
      const gName = str(a.jatek, 100), pName = str(a.projekt, 100);
      if (text.length < 2 || (!gName === !pName)) throw new ConflictError('BAD_INPUT', 'Mondd meg, melyik játékhoz vagy projekthez, és mi legyen a jegyzet.');
      const like = (s: string) => '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
      if (gName) {
        const g = await q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE deleted_at IS NULL AND merged_into IS NULL AND name ILIKE $1 ORDER BY (lower(name) = lower($2)) DESC, last_contact_at DESC NULLS LAST LIMIT 3`, [like(gName), gName]);
        if (!g.length) throw new ConflictError('NOT_FOUND', `Nincs „${gName}” nevű játék.`);
        if (g.length > 1 && g[0].name.toLowerCase() !== gName.toLowerCase()) throw new ConflictError('AMBIGUOUS', `Több játék illik rá: ${g.map((x) => x.name).join(', ')}. Melyik?`);
        kind = 'jegyzet'; payload = { gameId: g[0].id, text };
        readback = `Jegyzet a(z) ${g[0].name} játékhoz: „${text}”.`;
      } else {
        const p = await q<{ id: string; name: string }>(`SELECT id, name FROM projects WHERE deleted_at IS NULL AND name ILIKE $1 ORDER BY (lower(name) = lower($2)) DESC, updated_at DESC LIMIT 3`, [like(pName), pName]);
        if (!p.length) throw new ConflictError('NOT_FOUND', `Nincs „${pName}” nevű projekt.`);
        if (p.length > 1 && p[0].name.toLowerCase() !== pName.toLowerCase()) throw new ConflictError('AMBIGUOUS', `Több projekt illik rá: ${p.map((x) => x.name).join(', ')}. Melyik?`);
        kind = 'jegyzet'; payload = { projectId: p[0].id, text };
        readback = `Jegyzet a(z) ${p[0].name} projekthez: „${text}”.`;
      }
      break;
    }
    case 'javaslat_dontes': {
      const t = await thread(a.levelezes_id);
      const dec = String(a.dontes) as keyof typeof DECISION_LABEL;
      if (!(dec in DECISION_LABEL)) throw new ConflictError('BAD_INPUT', 'Ismeretlen döntés.');
      const reason = str(a.indok, 500);
      let missing = '';
      if (dec === 'kell') {
        // 2026-12-28: hiányos kapunál a szóbeli „Kell” is csak Dani indokával rögzíthető, és előtte elhangzik, mi hiányzik (mint a felületen)
        const s = await latestScore(t.id);
        if (!s) throw new ConflictError('NO_SCORE', 'Ehhez a levelezéshez még nincs Publisher Score.');
        const g = await gateFor(t.id, s);
        if (g.status === 'QA') throw new ConflictError('QA_GATE', 'Beküldött teszt nélkül (vagy kritikus hibával) nem adható elvi jóváhagyás.');
        if (g.status !== 'DONTESRE_KESZ') {
          missing = g.items.filter((x) => !x.ok).map((x) => x.label).slice(0, 6).join(', ') || 'a végső kapu feltételei';
          if (reason.length < 5) throw new ConflictError('REASON_REQUIRED', `A „Kell” döntéshez még hiányzik: ${missing}. Mondd el Daninak, és kérdezd meg, miért dönt mégis így – az indokot az ő szavaival add át.`);
        }
      }
      kind = 'dontes'; payload = { threadId: t.id, decision: dec, reason };
      readback = `Döntés – ${title(t)}: ${DECISION_LABEL[dec]}.${missing ? ` Figyelem, még hiányzik: ${missing}.` : ''}${reason ? ` Indok: ${reason}.` : ''}`;
      break;
    }
    case 'javaslat_lezaras': {
      const t = await thread(a.levelezes_id);
      const spam = a.mod === 'spam';
      kind = spam ? 'spam' : 'lezaras'; payload = { threadId: t.id };
      readback = spam ? `Spamnek jelölöm: ${title(t)}. Lekerül a válaszra várók közül, a választerv elvetve; a Gmailből nem törlődik.` : `Lezárom, nem igényel választ: ${title(t)}. Eltűnik a listáról, és olvasott lesz.`;
      break;
    }
    default: throw new ConflictError('BAD_INPUT', `Ismeretlen javaslat: ${name}`);
  }
  // egyszerre egy nyitott javaslat: a régit felülírja
  await q(`UPDATE voice_actions SET status = 'elvetve', result = 'Új javaslat váltotta.' WHERE conversation_id = $1 AND status = 'javasolt'`, [ctx.conversationId]);
  const r = await q1<{ id: string }>(`INSERT INTO voice_actions (conversation_id, user_id, kind, payload, readback) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [ctx.conversationId, ctx.userId, kind, JSON.stringify(payload), readback]);
  await audit({ userId: ctx.userId, action: 'voice_action_proposed', entityType: 'voice_action', entityId: r!.id, details: { kind } });
  return { id: r!.id, readback, kind };
}

// ---------------------------------------------------------------------------------------------
// Megerősítés + végrehajtás
// ---------------------------------------------------------------------------------------------
export type Pending = { id: string; kind: ActionKind; payload: Json; readback: string; user_id: string };
/** A beszélgetés nyitott javaslata – csak ha az utolsó asszisztens-válasz tette (azóta nem volt kérdés), és nem járt le. */
export async function pendingFor(conversationId: string): Promise<Pending | null> {
  await q(`UPDATE voice_actions SET status = 'lejart' WHERE conversation_id = $1 AND status = 'javasolt' AND created_at < now() - make_interval(mins => $2)`, [conversationId, PROPOSAL_TTL_MIN]);
  const p = await q1<Pending>(`SELECT id, kind, payload, readback, user_id FROM voice_actions WHERE conversation_id = $1 AND status = 'javasolt' ORDER BY created_at DESC LIMIT 1`, [conversationId]);
  if (!p) return null;
  const after = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM voice_turns WHERE conversation_id = $1 AND role = 'user' AND at > (SELECT created_at FROM voice_actions WHERE id = $2)`, [conversationId, p.id]);   // az idő az adatbázisban marad: a JS-dátum ezredmásodpercre kerekítene
  if (after!.n > 0) { await q(`UPDATE voice_actions SET status = 'elvetve', result = 'Nem a következő mondatban hagyták jóvá.' WHERE id = $1`, [p.id]); return null; }
  return p;
}

export async function rejectPending(p: Pending, text: string, reason: string) {
  await q(`UPDATE voice_actions SET status = 'elvetve', confirm_text = $2, result = $3 WHERE id = $1 AND status = 'javasolt'`, [p.id, text.slice(0, 500), reason]);
  await audit({ userId: p.user_id, action: 'voice_action_rejected', entityType: 'voice_action', entityId: p.id, details: { said: text.slice(0, 200), reason } });
}

/** Dani „igen”-je után: végrehajtás (levélnél: sorba állítás 10 percre). Visszaad egy kimondható mondatot. */
export async function confirmPending(p: Pending, text: string, u: { id: string; role: Role }): Promise<string> {
  if (u.role !== 'admin' || u.id !== p.user_id) { await rejectPending(p, text, 'Nem admin.'); return 'Szóbeli végrehajtást csak admin kérhet – nem csináltam meg.'; }
  const claimed = await q(`UPDATE voice_actions SET confirm_text = $2, confirmed_at = now() WHERE id = $1 AND status = 'javasolt' AND confirmed_at IS NULL RETURNING id`, [p.id, text.slice(0, 500)]);
  if (!claimed.length) return 'Ezt már feldolgoztam.';
  await audit({ userId: u.id, action: 'voice_action_confirmed', entityType: 'voice_action', entityId: p.id, details: { kind: p.kind, said: text.slice(0, 200) } });
  const done = async (status: 'vegrehajtva' | 'sikertelen' | 'varakozik', result: string) => {
    await q(`UPDATE voice_actions SET status = $2, result = $3, executed_at = CASE WHEN $2 = 'varakozik' THEN NULL ELSE now() END WHERE id = $1`, [p.id, status, result]);
    await audit({ userId: u.id, action: status === 'sikertelen' ? 'voice_action_failed' : 'voice_action_executed', entityType: 'voice_action', entityId: p.id, details: { kind: p.kind, result: result.slice(0, 200) } });
    return result;
  };
  const a = p.payload;
  try {
    switch (p.kind) {
      case 'level': {
        if (await emailStopped()) return done('sikertelen', 'A levélküldés le van állítva (vészleállítás), ezért nem küldtem el.');
        let version = Number(a.version);
        if (a.newBody) {
          const d = await q1<{ to_addrs: string[]; cc_addrs: string[]; reply_all: boolean; bcc_on: boolean }>(`SELECT to_addrs, cc_addrs, reply_all, bcc_on FROM drafts WHERE id = $1`, [a.draftId]);
          if (!d) return done('sikertelen', 'A tervezet közben eltűnt – nem küldtem el.');
          version = (await updateDraft(String(a.draftId), version, { body: String(a.newBody), to: d.to_addrs, cc: d.cc_addrs, replyAll: d.reply_all, bccOn: d.bcc_on }, u.id)).version;
        }
        await q(`UPDATE voice_actions SET payload = payload || $2::jsonb, execute_at = now() + make_interval(mins => $3) WHERE id = $1`, [p.id, JSON.stringify({ version }), SEND_DELAY_MIN]);
        return done('varakozik', `Rendben. ${SEND_DELAY_MIN} perc múlva elküldöm. Ha meggondolod magad, mondd, hogy „állítsd le”, vagy az appban vond vissza.`);
      }
      case 'atiras': {
        const d = await q1<{ to_addrs: string[]; cc_addrs: string[]; reply_all: boolean; bcc_on: boolean }>(`SELECT to_addrs, cc_addrs, reply_all, bcc_on FROM drafts WHERE id = $1`, [a.draftId]);
        if (!d) return done('sikertelen', 'A tervezet közben eltűnt – nem írtam át.');
        await updateDraft(String(a.draftId), Number(a.version), { body: String(a.newBody), to: d.to_addrs, cc: d.cc_addrs, replyAll: d.reply_all, bccOn: d.bcc_on }, u.id);
        return done('vegrehajtva', 'Átírtam a választervet. Elküldeni még nem küldtem el.');
      }
      case 'szabaly': {
        await createRule({ id: u.id, role: u.role }, { text: String(a.text), scope: String(a.scope ?? ''), kind: 'vallalati' });
        return done('vegrehajtva', 'Felvettem a szabályt, mostantól aktív.');
      }
      case 'feladat': {
        await createTask({ title: String(a.title), reason: String(a.reason ?? ''), ownerId: (a.ownerId as string | null) ?? null, due: (a.due as string | null) ?? null,
          priority: a.priority as TaskPriority, source: 'hang' }, u.id);
        return done('vegrehajtva', 'Felvettem a feladatot.');
      }
      case 'jegyzet': {
        if (a.gameId) await addEvent(String(a.gameId), { at: new Date(), kind: 'jegyzet', text: `${String(a.text)} (hangasszisztens)`, sourceType: 'kezi' });
        else await addNote(String(a.projectId), String(a.text), u.id);
        return done('vegrehajtva', 'Felírtam a jegyzetet.');
      }
      case 'dontes': {
        await decide(String(a.threadId), a.decision as 'kell' | 'nem_kell' | 'tovabbi_adat', String(a.reason ?? '') || (a.decision === 'kell' ? '' : 'Szóbeli döntés (hangasszisztens).'), u.id);   // „Kell” hiányos kapunál valódi indok nélkül nem rögzül
        return done('vegrehajtva', 'Rögzítettem a döntést.');
      }
      case 'lezaras': {
        await threadAction(String(a.threadId), { type: 'nem_igenyel' }, u.id);
        return done('vegrehajtva', 'Lezártam, nem igényel választ.');
      }
      case 'spam': {
        await decideInboxSpam(String(a.threadId), true, false, u.id);
        return done('vegrehajtva', 'Spamnek jelöltem.');
      }
    }
  } catch (e) {
    const msg = e instanceof ConflictError ? e.message : 'Váratlan hiba történt.';
    if (!(e instanceof ConflictError)) console.error(e);
    return done('sikertelen', `Nem sikerült: ${msg}`);
  }
  return done('sikertelen', 'Ismeretlen művelet.');
}

/** „Állítsd le”: a még ki nem ment, szóban jóváhagyott levelek visszavonása (egy vagy mind). */
export async function cancelWaiting(userId: string, id?: string): Promise<number> {
  const r = await q<{ id: string }>(`UPDATE voice_actions SET status = 'visszavonva', result = 'Visszavonva, nem ment ki.', executed_at = now()
    WHERE user_id = $1 AND status = 'varakozik' AND ($2::uuid IS NULL OR id = $2) RETURNING id`, [userId, id ?? null]);
  for (const x of r) await audit({ userId, action: 'voice_send_cancelled', entityType: 'voice_action', entityId: x.id });
  return r.length;
}

/** Worker: a 10 perce várakozó, szóban jóváhagyott levelek elküldése a szokásos jóváhagyás + küldés útvonalon. */
export async function voiceSendTick(limit = 5): Promise<{ sent: number; failed: number }> {
  const due = await q<{ id: string; user_id: string; payload: Json; readback: string }>(
    `UPDATE voice_actions SET status = 'vegrehajtva', executed_at = now() WHERE id IN (
       SELECT id FROM voice_actions WHERE status = 'varakozik' AND execute_at <= now() ORDER BY execute_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, user_id, payload, readback`, [limit]);
  let sent = 0, failed = 0;
  for (const x of due) {
    const u = await q1<{ role: string; active: boolean }>(`SELECT role, active FROM users WHERE id = $1`, [x.user_id]);
    const a = x.payload;
    const r = u?.active && u.role === 'admin'
      ? await approveAndSend({ userId: x.user_id, draftId: String(a.draftId), version: Number(a.version), expectedLastMessageId: String(a.expectedLastMessageId),
        idempotencyKey: 'voice_' + x.id.replace(/-/g, ''), mode: 'egyedi' })
      : { ok: false, status: 'elutasitva', message: 'A jóváhagyó már nem aktív admin.' };
    const ok = r.ok;
    const msg = ok ? 'Elküldve.' : `Nem ment ki: ${r.message}`;
    await q(`UPDATE voice_actions SET status = $2, result = $3 WHERE id = $1`, [x.id, ok ? 'vegrehajtva' : 'sikertelen', msg]);
    const subj = x.readback.replace(/^Levél elküldése: /, '').split('. Címzett')[0];
    await q(`INSERT INTO notifications (user_id, title, body, url) VALUES ($1, $2, $3, $4)`,
      [x.user_id, ok ? 'Elküldtem (hangasszisztens)' : 'Nem ment ki (hangasszisztens)', `${subj} – ${msg}`.slice(0, 500), `/levelek/${String(a.threadId)}`]).catch(() => {});
    if (ok) sent++; else failed++;
  }
  return { sent, failed };
}

/** A felhasználó várakozó (10 perces) levelei – a Hang oldalon visszavonás gombbal. */
export async function waitingSends(userId: string) {
  return q<{ id: string; readback: string; execute_at: string }>(`SELECT id, readback, execute_at FROM voice_actions WHERE user_id = $1 AND status = 'varakozik' ORDER BY execute_at`, [userId]);
}

// ---------------------------------------------------------------------------------------------
// Emlékek (3. lépés)
// ---------------------------------------------------------------------------------------------
export async function remember(userId: string, text: string): Promise<string> {
  const t = text.trim().slice(0, 500);
  if (t.length < 3) throw new ConflictError('BAD_INPUT', 'Üres emlék.');
  const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM voice_memories WHERE user_id = $1 AND deleted_at IS NULL`, [userId]))!.n;
  if (n >= 200) throw new ConflictError('TOO_MANY', 'Túl sok emlék van már – töröld a feleslegeseket a Hang oldalon.');
  const r = await q1<{ id: string }>(`INSERT INTO voice_memories (user_id, text) VALUES ($1, $2) RETURNING id`, [userId, maskKeys(t)]);
  await audit({ userId, action: 'voice_memory_saved', entityType: 'voice_memory', entityId: r!.id });
  return r!.id;
}
export async function memories(userId: string, limit = 50) {
  return q<{ id: string; text: string; created_at: string }>(`SELECT id, text, created_at FROM voice_memories WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT $2`, [userId, limit]);
}
export async function forget(userId: string, id: string): Promise<boolean> {
  const r = await q(`UPDATE voice_memories SET deleted_at = now() WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`, [id, userId]);
  if (r.length) await audit({ userId, action: 'voice_memory_deleted', entityType: 'voice_memory', entityId: id });
  return r.length > 0;
}
