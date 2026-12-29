import { keyHash } from './qa-key-hash';
import { q } from './db';
import { lastRealMessage } from './internal-out';
import { getSendConfig } from './settings';
import { detectKeys, detectKeysWithContext, maskKeys } from './keys';
import { stripQuoted } from './quoted';

/**
 * Dani 2026-12-16 („Építsd be”): ha a fejlesztő játszható buildet / demót küldött vagy ígért, és még senki nem próbálta ki
 * (nincs beküldött emberi QA-űrlap a játékhoz), az elutasítás nem mehet ki magától – előbb ki kell próbálni.
 * A felismerés szándékosan tág (inkább kerüljön ember elé, mint hogy kipróbálatlan játékot utasítsunk el).
 */
export const BUILD_RE = new RegExp([
  String.raw`playable[^.]{0,25}\b(build|version|demo|prototype)`,
  String.raw`\b(test|beta|alpha|demo|windows|pc|quest|android|apk|steam|vr|dev)[ -]build`,
  String.raw`\b(send|sending|sent|share|sharing|shared|attach|attached|upload|uploaded|prepare|preparing|provide)\b[^.]{0,40}\b(build|demo)\b(?!\s*(video|trailer|reel|footage|clip))`,
  String.raw`\b(build|demo)\b(?!\s*(video|trailer|reel|footage|clip))[^.]{0,40}\b(ready|attached|link|download)`,
  String.raw`\bsteam keys?\b`, String.raw`\bdownload link\b`, String.raw`itch\.io`, String.raw`\btestflight\b`, String.raw`\bapp ?lab\b`, String.raw`\bsidequest\b`,
  String.raw`\.(apk|exe)\b`,
  String.raw`játszható (build|verzió|demó|demo)`, String.raw`\bbuild(et)?\b[^.]{0,30}(küld|csatol|feltölt)`,
].join('|'), 'i');

/** „Még nincs játszható build / demó” (Dani 2026-12-26: a tagadott mondat nem küldött vagy ígért build). */
const NO_BUILD = new RegExp([
  String.raw`\b(?:no|without|lacks?|(?:do|does|did)(?:n[’']t| not)(?: yet| currently)? have|have(?:n[’']t| not)(?: yet)? got)(?: yet)?(?: (?:a|an|any))?(?: (?:playable|public|working|shareable|finished|steam|quest|meta|vr|pc|windows|test|early)){0,3} (?:builds?|demos?|prototypes?|versions?)\b(?! (?:videos?|trailers?|reels?|footage|clips?|issues?|problems?|errors?))(?: (?:yet|available|ready))*`,
  String.raw`\b(?:build|demo|prototype) (?:is|does)(?:n[’']t| not)(?: yet)? (?:exist|ready|available|playable)\b(?: yet)?`,
  String.raw`\b(?:még )?(?:nincs|nincsen)(?: még)?(?: (?:kipróbálható|játszható|működő|kész)){0,2} (?:build\p{L}*|demó\p{L}*|demo\p{L}*|prototípus\p{L}*|verzió\p{L}*)`,
].join('|'), 'giu');
const flat = (text: string) => text.replace(/\s+/g, ' ');

export function mentionsBuild(text: string): boolean {
  if (detectKeys(text).length) return true;   // a megadott promókód / kulcs is játszható hozzáférés (2026-12-26)
  if (!BUILD_RE.test(text)) return false;
  const f = flat(text), cut = f.replace(NO_BUILD, ' ');
  return cut === f || BUILD_RE.test(cut);
}
/** A partner kimondja, hogy még nincs játszható build, és mást (kulcs, demó, letöltés) sem küldött vagy ígért: ötlet- / koncepció-szakasz. */
export function saysNoBuild(text: string): boolean {
  if (detectKeys(text).length) return false;
  const f = flat(text), cut = f.replace(NO_BUILD, ' ');
  return cut !== f && !BUILD_RE.test(cut);
}
/** Azok a levelezések, ahol a partner legutóbbi levelei szerint még nincs játszható build (idézet nélkül nézve). */
export async function noBuildThreads(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await q<{ thread_id: string; text: string; names: string }>(
    `SELECT m.thread_id, coalesce(m.body_text, '') AS text, coalesce((SELECT string_agg(a->>'name', E'\\n') FROM jsonb_array_elements(m.attachments) a), '') AS names
       FROM mail_messages m WHERE m.thread_id = ANY($1) AND m.direction = 'in' ORDER BY m.sent_at`, [threadIds]);
  const out = new Set<string>();
  // időrendben: ha később mégis küld vagy ígér buildet, már nem koncepció-szakasz
  for (const r of rows) { const t = `${stripQuoted(r.text)}\n${r.names}`; if (saysNoBuild(t)) out.add(r.thread_id); else if (mentionsBuild(t)) out.delete(r.thread_id); }
  return out;
}
/**
 * Kész játékra való adatot kér-e a válasz (videó, wishlist, eladás, csapatméret, irányítás) feltétel nélkül. A „ha már van build, küldjétek a videót is” rendben van.
 */
const FINISHED_ASK = /\bgameplay (?:video|footage|trailer)s?\b|\bwish ?lists?\b|\b(?:sales|revenue) (?:figures?|numbers?|data|so far)\b|\bsales so far\b|\bteam size\b|\b(?:description|explanation) of the controls\b|játékmenet-videó|kívánságlist|eladási (?:adat|szám)|eddigi eladás|csapatméret/iu;
const CONDITION = /\b(?:once|when|whenever|if|as soon as|after|later)\b|(?<!\p{L})(?:ha|amint|amikor|később)(?!\p{L})/iu;
export const asksFinishedGameData = (body: string): boolean => body.split(/(?<=[.!?])\s+|\n\s*\n/).some((s) => FINISHED_ASK.test(s) && !CONDITION.test(s));
export const NO_BUILD_ERROR = 'a partner szerint még nincs játszható build: videót, eladást, wishlistet, csapatméretet ne kérj, a kérdéseire válaszolj';

/** A fejlesztő (csak a bejövő levelekben, a csatolmányneveket is nézve) buildet / demót / kulcsot küldött vagy ígért-e – a Publisher Score „Build” részpontjához. */
export async function buildMentioned(threadId: string): Promise<boolean> {
  const rows = await q<{ text: string }>(
    `SELECT coalesce(m.body_text, '') || E'\n' || coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS text
       FROM mail_messages m WHERE m.thread_id = $1 AND m.direction = 'in'`, [threadId]);
  return rows.some((r) => mentionsBuild(r.text));
}

export type BuildState = 'van' | 'windows' | null;
/** Mondat, amely kifejezetten Windows-buildről szól (Steam / Quest nélkül, nem tagadva). */
const WIN_BUILD = /\bwindows\b[^.!?\n]{0,30}\b(?:build|demo|prototype|version|exe|executable)\b|\b(?:build|demo|prototype|version|executable)\b[^.!?\n]{0,30}\bwindows\b|\.(?:exe|msi)\b|\bpc[ -]build\b/i;
export function windowsBuildSentence(text: string): boolean {
  return text.split(/(?<=[.!?])\s+|\n/).some((s) => WIN_BUILD.test(s) && !/\b(?:steam|quest|meta|oculus|apk)\b/i.test(s) && !/\b(?:no|not|never|without|cannot)\b|n[’']t\b/i.test(s));
}
/**
 * A „Build” részponthoz (Dani 2026-12-24: „ha csak windowzos build van az 0 pont”): „windows” = a levelekben Windows-build van, Steam- / Quest-buildet, kulcsot nem adtak;
 * „van” = buildet / demót / kulcsot küldtek vagy ígértek; null = szó sem volt róla.
 */
export async function buildState(threadId: string): Promise<BuildState> {
  if (!(await buildMentioned(threadId))) return null;
  if ((await steamQuestBuildThreads([threadId])).size) return 'van';
  const rows = await q<{ body: string; names: string }>(
    `SELECT coalesce(m.body_text, '') AS body, coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS names
       FROM mail_messages m WHERE m.thread_id = $1 AND m.direction = 'in'`, [threadId]);
  return rows.some((r) => windowsBuildSentence(`${stripQuoted(r.body)}\n${r.names}`)) ? 'windows' : 'van';
}

/** Azok a levelezések (a megadottak közül), ahol a fejlesztő buildet küldött / ígért, de a játékhoz még nincs emberi QA. */
export async function buildUntested(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await q<{ thread_id: string; text: string; tested: boolean }>(
    `SELECT m.thread_id, coalesce(m.body_text, '') || E'\n' || coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS text,
            EXISTS (SELECT 1 FROM qa_reports r JOIN qa_assignments qa ON qa.id = r.assignment_id
                     WHERE r.game_id = t.game_id AND qa.status IN ('submitted', 'reviewed')) AS tested
       FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id
      WHERE m.thread_id = ANY($1) AND m.direction = 'in'`, [threadIds]);
  const out = new Set<string>();
  for (const r of rows) if (!r.tested && mentionsBuild(r.text)) out.add(r.thread_id);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Steam- / Meta Quest-build (Dani 2026-12-18 és 2026-12-22: Windows-buildet nem próbálunk ki – csak Steam- vagy Quest-build elég)
// ---------------------------------------------------------------------------------------------
const ACCEPTED = /\bsteam[ -]?(?:play ?test|builds?|keys?|codes?|beta|demo|access)\b|\bplay ?test (?:keys?|access|invit\w*|link)\b|\b(?:quest|oculus|meta)[ -]?(?:\d ?)?(?:builds?|keys?|demo|apk)\b|\brelease channel\b|\bapp ?lab\b|\bsidequest\b|\bapk\b|\bdemo\b[^.!?\n]{0,30}\bon (?:steam|quest|the meta)\b|\b(?:build|demo|prototype)\b[^.!?]{0,60}\b(?:for|on)\s+(?:the\s+)?(?:meta\s+quest|quest|steam|oculus)\b|(?<!\p{L})(?:steam|quest)[- ]?(?:kulcs|build|demó)\p{L}*/iu;
/** Tagadás, feltétel vagy „még nincs kész” ugyanabban a mondatban: ez nem átadott build. */
const NOT_YET = /\b(?:no|not|never|without|unfortunately|if|once|when|whenever|until|unless|yet|soon|later|would|could|should|might|cannot|can't|waiting|pending|instead of|rather than|working on|set(?:ting)? up|prepar\w+|plan\w*|look(?:ing)? into|will|prefer\w*|requir\w*|need\w*|understand)\b|n[’']t\b|(?<!\p{L})(?:nincs|nem|még|ha|majd|amint|hamarosan)(?!\p{L})/iu;

/** A partner saját szövegében (idézet nélkül) átadott Steam- / Quest-build, kulcs vagy hozzáférés. Szándékosan tág: ha kétes, inkább ember nézze meg. */
export function givesSteamOrQuestBuild(text: string): boolean {
  return text.split(/(?<=[.!?])\s+|\n\s*\n/).some((s) => ACCEPTED.test(s) && !NOT_YET.test(s));
}
/** Csak Windows-build (PC-s futtatható állomány, letöltés) – Steam- / Quest-build nélkül. */
export function windowsOnlyBuild(text: string): boolean {
  return /\bwindows\b|\.(?:exe|msi)\b|\bstandalone[ -](?:build|version|exe\w*|download|pc)\b|\bpc[ -]build\b/i.test(text) && mentionsBuild(text) && !givesSteamOrQuestBuild(text);
}

/**
 * Azok a levelezések (a megadottak közül), ahol már van kipróbálható Steam- vagy Quest-build: kulcs a kulcstárban, .apk melléklet, kulcs a levélben,
 * vagy a partner azt írta, hogy átadta. Ilyenkor az üzleti kérdésről ember dönt.
 */
export async function steamQuestBuildThreads(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await q<{ thread_id: string; text: string; names: string; has_key: boolean }>(
    `SELECT m.thread_id, coalesce(m.body_text, '') AS text, coalesce((SELECT string_agg(a->>'name', E'\n') FROM jsonb_array_elements(m.attachments) a), '') AS names,
            EXISTS (SELECT 1 FROM game_keys k WHERE k.game_id = t.game_id) AS has_key
       FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id WHERE m.thread_id = ANY($1) AND m.direction = 'in'`, [threadIds]);
  const out = new Set<string>();
  for (const r of rows) {
    if (r.has_key || /\.(apk|aab)$/im.test(r.names) || detectKeys(r.text).length || givesSteamOrQuestBuild(stripQuoted(r.text))) out.add(r.thread_id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// PC-s játék (Dani 2026-12-26: „latszik hogy PC only jatek azaz ide felesleges beirni hogy quest build vagy key kell”)
// ---------------------------------------------------------------------------------------------
/** VR-ra utaló jel. A „quest” szó önmagában nem az (side quest), a „Mr.” sem; mérve 104 valódi levelezésen (2026-12-26). */
const VR_SIGN = /\b(?:pc|steam|ps)? ?vr ?2?\b|\bvirtual[ -]reality\b|\bmixed[ -]reality\b|\bxr\b|\bmeta[ -]quest\b|\bquest ?(?:[23]s?|pro|store|headsets?)\b|\b(?:on|for) (?:the )?quest\b|\boculus\b|\bhorizon (?:os|store)\b|\bsidequest(?:vr)?\b|\bheadsets?\b|\bvirtuális valóság/i;
export const vrSign = (text: string): boolean => VR_SIGN.test(text);
/** Quest-buildet / -kulcsot kér vagy említ-e a válaszunk (a játékbeli „side quest” nem az). */
export const asksQuest = (body: string): boolean => /\bmeta[ -]quest\b|\bquest[ -]?(?:[23]s? )?(?:builds?|keys?|codes?|release|version|demo|access|store|apk|kulcs\p{L}*|változat\p{L}*|verzió\p{L}*)|\b(?:steam|pc)(?: key| build)? (?:or|and|vagy|és|\/) (?:an? |the )?quest\b|\boculus\b|\brelease channel\b/iu.test(body);
/**
 * Azok a levelezések, ahol semmi nem utal VR-ra: sem a partner levelei és mellékletei, sem a tárgy, sem a bolti / adatlap-adat. Itt csak Steam-buildet kérünk.
 * Ha bármi VR-ra utal, vagy nincs miből megítélni (nincs bejövő szöveg), nem számít PC-snek.
 */
export async function pcOnlyThreads(threadIds: string[]): Promise<Set<string>> {
  if (!threadIds.length) return new Set();
  const rows = await q<{ id: string; subject: string; vr: boolean; body: string[] | null; docs: string | null }>(`SELECT t.id, t.subject,
      (coalesce(g.platform_group = 'vr', false) OR EXISTS (SELECT 1 FROM unnest(g.platforms) p WHERE p ~* 'quest|vr')
        OR EXISTS (SELECT 1 FROM unnest(ARRAY[t.store_check, g.store_check]) sc, jsonb_array_elements(CASE WHEN jsonb_typeof(sc->'items') = 'array' THEN sc->'items' ELSE '[]'::jsonb END) i
          WHERE jsonb_typeof(i->'quest') = 'object' OR jsonb_typeof(i->'sq') = 'object' OR i->'steam'->>'vr' = 'true')) AS vr,
      (SELECT array_agg(coalesce(m.body_text, '')) FROM mail_messages m WHERE m.thread_id = t.id AND m.direction = 'in') AS body,
      (SELECT string_agg(x.text, E'\n') FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = t.id AND m.direction = 'in' AND x.status = 'kesz') AS docs
    FROM mail_threads t LEFT JOIN games g ON g.id = t.game_id AND g.deleted_at IS NULL WHERE t.id = ANY($1)`, [threadIds]);
  return new Set(rows.filter((r) => !r.vr && (r.body ?? []).some((b) => b.trim()) && !vrSign([r.subject, ...(r.body ?? []).map(stripQuoted), r.docs ?? ''].join('\n'))).map((r) => r.id));
}
/** A küldhető válasz hibája PC-s játéknál; '' = rendben. */
export const PC_QUEST_ERROR = 'PC-s játék: Quest-buildet / -kulcsot ne kérj, csak Steam-kulcsot vagy Steam Playtestet';

// ---------------------------------------------------------------------------------------------
// Már kaptunk kódot / kulcsot (Dani 2026-12-26, Minta Stúdió: „kaptunk promo kodot de megis quest buildet kerunk pedig anelkul is jatszhatnank csak a koddal”)
// ---------------------------------------------------------------------------------------------
/** Amelyik kulcsról a tesztelő jelezte, hogy nem működik (2026-12-27), az nem hozzáférés: a Claude ne úgy vegye, hogy ki tudjuk próbálni. */
async function brokenHashes(): Promise<Set<string>> {
  return new Set((await q<{ key_hash: string }>(`SELECT key_hash FROM game_keys WHERE status = 'hibas'`)).map((r) => r.key_hash));
}
/** A partner leveleiben kapott kódok / kulcsok platformja és szűk (kitakart) szövegkörnyezete – ebből látszik, MELYIK játékhoz szól. A kód maga nincs benne. */
export async function receivedKeys(threadIds: string[]): Promise<Map<string, { platform: string; text: string }[]>> {
  const out = new Map<string, { platform: string; text: string }[]>();
  if (!threadIds.length) return out;
  const rows = await q<{ thread_id: string; text: string }>(`SELECT thread_id, coalesce(body_text, '') AS text FROM mail_messages WHERE thread_id = ANY($1) AND direction = 'in' ORDER BY sent_at DESC`, [threadIds]);
  const broken = await brokenHashes();
  for (const r of rows) for (const k of detectKeysWithContext(stripQuoted(r.text))) {
    if (broken.has(keyHash(k.code))) continue;
    const list = out.get(r.thread_id) ?? [];
    if (list.length < 5) out.set(r.thread_id, [...list, { platform: k.platform, text: maskKeys(k.context).split(k.code).join('[kulcs]').replace(/\s+/g, ' ').trim().slice(0, 260) }]);
  }
  return out;
}
const ASKS_BUILD = /\b(?:builds?|release channel|play ?test)\b|\b(?:steam|quest|meta|test|review)[ -]?(?:keys?|codes?)\b/i;
/** A válasz utal-e a kapott kódra / kulcsra (megköszönjük, megkaptuk, ezzel próbáljuk ki, vagy nem működik). */
const ACKS_KEY = /\b(?:thank\w*|appreciate\w*|received|got|redeem\w*|using|use|try|play)\b(?:(?!\b(?:could|can|would|please|share|send|provide|if|when)\b)[^.!?\n]){0,80}\b(?:codes?|keys?)\b|\b(?:your|the) (?:[\w'-]+ ){0,3}(?:codes?|keys?)\b[^.!?\n]{0,40}\b(?:you (?:sent|shared|provided|gave|included)|works?|working|valid|expired)\b|(?:kód|kulcs)\p{L}*[^.!?\n]{0,60}(?:köszön|megkap|kipróbál)|köszön\p{L}*[^.!?\n]{0,60}(?:kód|kulcs)/iu;
export const asksBuildDespiteKey = (reply: string): boolean => ASKS_BUILD.test(reply) && !ACKS_KEY.test(reply);
/** A legutóbbi bejövő levélben kód / kulcs jött, a válasz mégis buildet kér, és a kódot szóba sem hozza. Ha arra a levélre már feleltünk (emlékeztető), nem vizsgáljuk. */
export async function ignoresReceivedKey(threadId: string, reply: string): Promise<boolean> {
  if (!asksBuildDespiteKey(reply)) return false;
  const r = await q<{ id: string; text: string }>(`SELECT m.id, coalesce(m.body_text, '') AS text FROM mail_threads t JOIN mail_messages m ON m.id = t.last_inbound_id WHERE t.id = $1`, [threadId]);
  if (!r[0] || (await lastRealMessage(threadId, (await getSendConfig()).fromAddress)) !== r[0].id) return false;
  const broken = await brokenHashes();
  return detectKeys(stripQuoted(r[0].text)).some((k) => !broken.has(keyHash(k.code)));
}
export const KEY_IGNORED_ERROR = 'A partner már küldött kódot / kulcsot: köszönd meg, írd, hogy azzal kipróbáljuk, és ahhoz a játékhoz ne kérj buildet (másik játékhoz csak a nevével)';
