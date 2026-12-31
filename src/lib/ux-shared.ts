/**
 * Használat rögzítése (Dani 2026-12-29) – a böngésző és a szerver közös szabályai. Minden, ami itt nincs felsorolva, elmarad:
 * a rögzítés csak a program SAJÁT szavait ismeri (oldalak, gombazonosítók, műveletfajták), így beírt szöveg, név, levél, kulcs, keresőszó nem kerülhet bele.
 * A szerver ugyanezekkel a függvényekkel újra megszűri, amit a böngésző küld.
 */
export const UX_KINDS = ['oldal', 'gomb', 'koppintas', 'muvelet', 'nemezt'] as const;
export const UX_RESULTS = ['siker', 'hiba', 'oldal', 'valtozas', 'semmi', 'megse', 'tiltott', 'kulso', 'lassu', 'gyors'] as const;
export type UxKind = (typeof UX_KINDS)[number];
export type UxResult = (typeof UX_RESULTS)[number];
/** n: hányadik lépés; t: a böngésző órája (ms); p: oldal mintája; pn: hányadik különböző oldal; e: gomb; r: eredmény; a: műveletfajta; s: válaszkód */
export type UxEvent = { n: number; t: number; k: UxKind; p: string; pn: number; e?: string; r?: UxResult; a?: string; s?: number };

/** Az oldalak és végpontok mappanevei (src/app). Új mappánál ide is fel kell venni – tests/ux-analytics.test.ts szól, ha kimaradt. */
const SEGMENTS = new Set((''
  + 'accounts action adatbazis add ai api app approve assets assign asztalon auth authorize auto-read auto-share autonomy batch beallitasok belepes block briefing budget '
  + 'callback changes coach competitor-alerts competitor-suggestions competitors conflicts connect contacts content creators csapat csv db deals decisions demo desk '
  + 'dev-outreach dev-outreach-auto digest discard disconnect dismiss division-tasks draft drafts elso-inditas entries evaluate events export feladatok felderites figyelo '
  + 'file files finance fiokok forward fx game-intel game-merges game-names game-reviews game-watch games gmail hang havi-elemzes health history ideas import inbox incoming '
  + 'influencers ingest interactions invite items jatekok jobs kampanyok kereses ketlepcsos key-proposals keys kimutatas kreatorok lead-choice lehetosegek leiratkozas levelek '
  + 'link-review link-reviews lista login logout ma mail mail-files manual market marketing marketing-cap mcp measure meeting meghivo megjelenes megkeresesek memories merge '
  + 'metrics mfa monthly name notes notifications oauth oauth-authorization-server oauth-protected-resource ok onallosag optouts osszefoglalo outreach own-data packages '
  + 'password pending prepare preview project project-leads project-score projects projektek publisher publisher-score push qa qa-assign qa-auto qa-auto-key qa-key-import '
  + 'qa-summaries qa-threads queue read rebuild reconcile refresh register release reminder reminders results retry review rule-conflicts rule-suggestions rules sablonok '
  + 'sajat-adatok saved-filters scan scores scout send sender-rules sent-kinds settings setup similar-games slack social sources spam stage steam stops store studio-checks '
  + 'studio-size subscribe suggestions summary sync szabalyok tartalmak tasks tema templates testers teszteles thread-actions threads todos token topics tts undeliverable '
  + 'auto-stop outreach-auto szakaszok valogatas deck undo unqueue users versions videos voice waiting waiting-owners watch worker youtube'
  + ' ux hasznalat findings tidy meta meta-sales bovitmeny media links publications publish uploads upload video video-mode decide'
).split(/\s+/));
/** Nézetváltó paraméterek ismert értékei; minden más paraméter (pl. keresőszó) elmarad. */
const VIEWS: Record<string, Set<string>> = {
  f: new Set(['altalanos', 'levelezes', 'projektek', 'marketing', 'temak', 'dontes', 'folyamatban', 'kesobbre', 'kuka', 'lejart', 'osszes', 'spam', 'tajekoztato', 'torolt', 'elutasitott']),
  nezet: new Set(['uj', 'nekem', 'bejovo', 'elutasitott']),
};
/** Műveletfajták, amelyek a célokhoz kellenek; más érték nem kerül a rögzítésbe. „vissza” = a döntés visszavonása (üres érték). */
export const ACT_WORDS = new Set(['again', 'tovabb', 'elutasit', 'vissza', 'erdekel', 'nem_erdekel', 'javitas', 'nem_folytatjuk', 'folytatjuk', 'ujrateszt', 'assign', 'dismiss', 'submit', 'start', 'send', 'meeting', 'nem_igenyel', 'visszaallit', 'back', 'restore', 'cancel']);

/** /levelek/<azonosító>?q=keresés → /levelek/:x */
export function maskPath(pathAndQuery: string): string {
  const [path, query = ''] = pathAndQuery.split('#')[0].split('?');
  const p = '/' + path.split('/').filter(Boolean).slice(0, 8).map((s) => (SEGMENTS.has(s) ? s : ':x')).join('/');
  const sp = new URLSearchParams(query);
  for (const k of ['nezet', 'f']) { const v = sp.get(k); if (v && VIEWS[k].has(v)) return `${p}?${k}=${v}`; }
  return p;
}

/** Gomb-azonosító: csak a programban megszokott alak (kisbetű, szám, kötőjel); belső azonosító és hosszú szám elmarad. */
export function cleanElem(e: string | null | undefined): string | null {
  if (!e) return null;
  if (e.startsWith('link:/')) return `link:${maskPath(e.slice(5))}`;
  const x = e.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':x').replace(/\d{4,}/g, ':x');
  const m = /^([a-z0-9][a-z0-9_:-]{0,59})?(?:>([a-z]{1,8})#([0-9a-z]{1,7}))?$/i.exec(e.includes('>') ? e : x);
  if (!m || (!m[1] && !m[3])) return null;
  return m[3] ? `${m[1] ? cleanElem(m[1]) ?? '' : ''}>${m[2]}#${m[3]}` : m[1];
}

/** Rövid ellenőrzőszám egy gomb feliratáról: a szerver csak a programban szereplő, állandó feliratokét ismeri fel, a többit eldobja. */
export function textHash(s: string): string {
  let h = 0x811c9dc5;
  for (const c of normText(s)) { h ^= c.codePointAt(0)!; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
export const normText = (s: string) => s.replace(/\s+/g, ' ').trim();
