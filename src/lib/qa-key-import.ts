import { audit } from './audit';
import { q, q1, tx } from './db';
import { isTeamAddress, normEmail } from './email';
import { ConflictError } from './errors';
import { detectKeysWithContext } from './keys';
import { isAdmin, type Who } from './permissions';
import { notifyManagers, sealKey, type KeyPlatform } from './qa';
import { isStopped } from './stops';

/**
 * 8. QA – a fejlesztő levelében érkezett tesztkulcs magától a kulcstárba kerül (migráció 109; Dani 2026-12-22: „1. Ok”).
 *  - Játékhoz kötött, nem belső levelezés bejövő levele; az idézett (korábbi) sorok nem számítanak. Az élesítéskor a RÉGI leveleket is átnézi
 *    (Dani 2026-12-22: „A regieket is kuldje ki es tegye be”) – ezeket lehet, hogy már beváltotta valaki, ezért az értesítés ezt külön írja.
 *  - Kihagyja: amit mi küldtünk ki (pl. creatornak adott kulcs visszaidézve; a saját válaszunkban idézett fejlesztői kulcs nem ilyen), amiről a levél azt írja, hogy nem működik / lejárt / felhasznált,
 *    és ami mellett egy másik ismert játék neve áll – ezekről szól, ember dönt.
 *  - A kulcs csak titkosítva tárolódik; naplóba, értesítésbe, a Claude-nak nem kerül. A kiadás szabályai nem változnak
 *    (Admin jóváhagyása vagy a 12 órás, leállítható javaslat – qa-key-auto.ts).
 *  - Ha a levelezést később másik játékhoz kötik, a még szabad kulcs átkerül oda; ha leválasztják vagy elrejtik (pl. spam), a szabad kulcs kikerül.
 */

export type KeyImportSettings = { enabled: boolean; since: string | null };
export async function keyImportSettings(): Promise<KeyImportSettings> {
  const r = await q1<{ value: { enabled?: boolean; since?: string } }>(`SELECT value FROM app_settings WHERE key = 'qa.key_import'`);
  const since = r?.value?.since && Number.isFinite(Date.parse(r.value.since)) ? r.value.since : null;
  return { enabled: r?.value?.enabled === true, since };
}
/** Be / ki (csak Admin). Bekapcsoláskor a kikapcsolt idő alatt érkezett leveleket nem nézi vissza (azokat ember intézte). */
export async function setKeyImport(enabled: boolean, u: Who & { id: string }): Promise<KeyImportSettings> {
  if (!isAdmin(u)) throw new ConflictError('FORBIDDEN', 'A kulcsok automatikus átvételét csak Admin állíthatja.');
  const cur = await keyImportSettings();
  const next = { enabled, since: enabled && (!cur.enabled || !cur.since) ? new Date().toISOString() : cur.since };
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('qa.key_import', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(next), u.id]);
  await audit({ userId: u.id, action: enabled ? 'qa_key_import_on' : 'qa_key_import_off', entityType: 'app_settings', entityId: null });
  return next;
}

export type SkipReason = 'nem_mukodik' | 'masik_jatek' | 'mi_kuldtuk' | 'mar_megvan';
export const SKIP_LABEL: Record<SkipReason, string> = {
  nem_mukodik: 'a levél szerint nem működik / lejárt / felhasznált', masik_jatek: 'másik játék neve áll mellette', mi_kuldtuk: 'ezt mi küldtük ki', mar_megvan: 'már a kulcstárban van',
};

// „a kulcs nem működik / már felhasználták / lejárt” – a kulcs sorában vagy a szomszédos sorokban
const DEAD = new RegExp([
  String.raw`(does ?n[o']?t|doesn’t|did ?n[o']?t|didn’t|not|isn[’']?t|never) (work|working|valid|redeem\w*|activat\w*)`, String.raw`\bno longer (works?|valid|active)\b`,
  String.raw`\b(invalid|expired|revoked|duplicate)\b`, String.raw`\balready (been )?(used|redeemed|activated|claimed)\b`,
  String.raw`nem (működ\w*|mukod\w*|érvényes\w*)`, String.raw`\b(lejárt|érvénytelen\w*|visszavont\w*)`, String.raw`már (fel)?használt\w*`, String.raw`már beváltott\w*`,
].join('|'), 'i');
// „szólj, ha nem működik” – a feltételes mondat nem azt állítja, hogy a kulcs rossz
const CONDITIONAL = /\b(if|in case|should|unless|whether|ha|amennyiben)\b/i;
/** A levél szerint használhatatlan-e a kulcs (a kulcs szűk szövegkörnyezetéből, mondatonként). */
export const looksDead = (context: string) => context.split(/[.!?;\n]+/).some((s) => DEAD.test(s) && !CONDITIONAL.test(s));

const norm = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** Áll-e a kulcs mellett egy másik ismert játék neve, és nem a sajátja. A rövid (4 betűnél rövidebb) nevek nem számítanak. */
export function namesOtherGame(context: string, own: string[], others: string[]): boolean {
  const mine = own.map(norm).filter((x) => x.length > 2).sort((a, b) => b.length - a.length);
  let t = norm(context);
  for (const o of mine) t = t.split(o).join('  ');          // a saját név részei (pl. „Snowball” a „Snowball VR”-ban) ne számítsanak másiknak
  return others.some((o) => { const n = norm(o); return n.length >= 6 && t.includes(n) && !mine.includes(n); });
}

/**
 * Mi adtuk-e ki ezt a kulcsot. Igen, ha egy kimenő levelünkben már a bejövő levél ELŐTT szerepelt, vagy utána olyan külső címre ment, aki nem
 * résztvevője a bejövő levélnek (pl. creatornak továbbadva). A fejlesztőnek írt válaszunk, amely alul idézi az ő levelét, és a kollégáknak
 * továbbított levél nem számít (2026-12-22: élesben a régi kulcsok nagy részét ez tévesen kihagyta volna).
 */
async function sentByUs(code: string, inbound: { id: string; sent_at: Date; people: string[] }): Promise<boolean> {
  const outs = await q<{ before: boolean; rcpt: string[] }>(`SELECT o.sent_at < $2::timestamptz AS before, o.to_addrs || o.cc_addrs || o.bcc_addrs AS rcpt
    FROM mail_messages o WHERE o.direction = 'out' AND position($1 in o.body_text) > 0`, [code, inbound.sent_at]);
  const known = new Set(inbound.people.map(normEmail));
  return outs.some((o) => o.before || o.rcpt.some((a) => a.trim() && !isTeamAddress(a) && !known.has(normEmail(a))));
}

/** Ennél régebbi levél kulcsánál figyelmeztetünk: lehet, hogy már beváltották. */
const OLD_DAYS = 3;

const PLATFORM: Record<'Steam' | 'Quest' | 'ismeretlen', KeyPlatform> = { Steam: 'steam', Quest: 'meta_quest', ismeretlen: 'egyeb' };
const PLATFORM_LABEL: Record<string, string> = { steam: 'Steam', meta_quest: 'Meta Quest', egyeb: 'platform nem derült ki' };

/** A levelezés másik játékhoz került / leválasztották / elrejtették → a levélből jött, még szabad (soha meg nem nézett) kulcs kövesse. */
async function followThreads(): Promise<number> {
  const rows = await q<{ id: string; message_id: string; game_id: string; target: string | null }>(
    `SELECT k.id, k.source_message_id AS message_id, k.game_id, CASE WHEN t.hidden_at IS NULL AND NOT t.internal THEN t.game_id END AS target
       FROM game_keys k JOIN mail_messages m ON m.id = k.source_message_id JOIN mail_threads t ON t.id = m.thread_id
      WHERE k.source = 'level' AND k.status = 'szabad' AND k.revealed_count = 0
        AND (t.game_id IS DISTINCT FROM k.game_id OR t.hidden_at IS NOT NULL OR t.internal) LIMIT 100`);
  let n = 0;
  for (const r of rows) {
    await tx(async (c) => {
      const locked = (await c.query(`SELECT 1 FROM game_keys WHERE id = $1 AND status = 'szabad' AND revealed_count = 0 FOR UPDATE`, [r.id])).rows.length;
      if (!locked) return;
      const moved = r.target ? (await c.query(`UPDATE game_keys k SET game_id = $2 WHERE k.id = $1
        AND NOT EXISTS (SELECT 1 FROM game_keys o WHERE o.game_id = $2 AND o.key_hash = k.key_hash) RETURNING id`, [r.id, r.target])).rows.length : 0;
      if (!moved) {
        // nincs játék (leválasztva / elrejtve): kikerül, és a levél „nem átnézett” lesz – ha visszakötik, újra bekerülhet
        await c.query(`DELETE FROM game_keys WHERE id = $1`, [r.id]);
        await c.query(`DELETE FROM qa_key_scans WHERE message_id = $1`, [r.message_id]);
      }
      await audit({ userId: null, action: moved ? 'qa_key_import_moved' : 'qa_key_import_undone', entityType: 'game', entityId: r.game_id, details: { target: r.target } }, c);
      n++;
    });
  }
  return n;
}

/** Új levelek átnézése (worker, percenként). A kulcs a visszatérési értékben sincs benne. */
export async function importKeysFromMail(limit = 100): Promise<{ added: number; skipped: number; undone: number }> {
  const s = await keyImportSettings();
  if (!s.enabled || !s.since || await isStopped('workers')) return { added: 0, skipped: 0, undone: 0 };
  const undone = await followThreads();
  const rows = await q<{ id: string; game_id: string; name: string; aliases: string[]; body: string; sent_at: Date; old: boolean; people: string[] }>(
    `SELECT m.id, t.game_id, g.name, g.aliases, m.body_text AS body, m.sent_at, m.sent_at < now() - make_interval(days => ${OLD_DAYS}) AS old,
        array_remove(ARRAY[m.from_addr, m.reply_to] || m.to_addrs || m.cc_addrs, NULL) AS people
       FROM mail_messages m JOIN mail_threads t ON t.id = m.thread_id JOIN games g ON g.id = t.game_id
      WHERE m.direction = 'in' AND NOT m.is_automated AND m.sent_at >= $1::timestamptz
        AND t.hidden_at IS NULL AND NOT t.internal AND g.deleted_at IS NULL AND g.merged_into IS NULL AND g.origin <> 'versenytars'
        AND NOT EXISTS (SELECT 1 FROM qa_key_scans x WHERE x.message_id = m.id AND x.game_id = t.game_id)
        AND NOT EXISTS (SELECT 1 FROM outreach_drafts o WHERE o.reply_thread_id = t.id)
      ORDER BY m.sent_at LIMIT $2`, [s.since, limit]);
  if (!rows.length) return { added: 0, skipped: 0, undone };
  let others: { id: string; name: string; aliases: string[] }[] | null = null;
  let added = 0, skipped = 0;
  const done = new Map<string, { name: string; platforms: Map<string, number>; old: boolean }>();
  const ask = new Map<string, Set<SkipReason>>();
  for (const r of rows) {
    const found = detectKeysWithContext(r.body ?? '');
    const skip: Partial<Record<SkipReason, number>> = {};
    const skipOne = (why: SkipReason) => { skip[why] = (skip[why] ?? 0) + 1; };
    const ok: { code: string; platform: KeyPlatform }[] = [];
    for (const k of found) {
      if (looksDead(k.context)) { skipOne('nem_mukodik'); continue; }
      others ??= await q(`SELECT id, name, aliases FROM games WHERE merged_into IS NULL AND deleted_at IS NULL`);
      if (namesOtherGame(k.context, [r.name, ...r.aliases], others.filter((o) => o.id !== r.game_id).flatMap((o) => [o.name, ...o.aliases]))) { skipOne('masik_jatek'); continue; }
      if (await sentByUs(k.code, r)) { skipOne('mi_kuldtuk'); continue; }
      ok.push({ code: k.code, platform: PLATFORM[k.platform] });
    }
    const n = await tx(async (c) => {
      const mark = await c.query(`INSERT INTO qa_key_scans (message_id, game_id, added, skipped) VALUES ($1, $2, 0, '{}')
        ON CONFLICT (message_id) DO UPDATE SET game_id = EXCLUDED.game_id, scanned_at = now() RETURNING message_id`, [r.id, r.game_id]);
      if (!mark.rows.length) return 0;
      let ins = 0;
      for (const k of ok) {
        const e = sealKey(k.code);
        // bármelyik játéknál megvan már (kézzel feltöltve, visszavonva, másik levélből) → nem kerül be még egyszer
        const res = await c.query(`INSERT INTO game_keys (game_id, platform, key_box, key_hint, key_hash, source, source_message_id)
          SELECT $1, $2, $3, $4, $5, 'level', $6 WHERE NOT EXISTS (SELECT 1 FROM game_keys WHERE key_hash = $5)
          ON CONFLICT (game_id, key_hash) DO NOTHING RETURNING id`, [r.game_id, k.platform, e.box, e.hint, e.hash, r.id]);
        if (!res.rows.length) { skipOne('mar_megvan'); continue; }
        ins++;
        const d = done.get(r.game_id) ?? { name: r.name, platforms: new Map(), old: false };
        d.old ||= r.old;
        d.platforms.set(k.platform, (d.platforms.get(k.platform) ?? 0) + 1);
        done.set(r.game_id, d);
      }
      await c.query(`UPDATE qa_key_scans SET added = $2, skipped = $3 WHERE message_id = $1`, [r.id, ins, JSON.stringify(skip)]);
      // a „Tesztelésre javasolt” sorban ne maradjon a régi kérés („tedd a kulcstárba”)
      if (ins) await c.query(`UPDATE qa_suggestions SET auto_note = $2 WHERE message_id = $1 AND status = 'nyitott'`, [r.id, importedNote(ins, r.old)]);
      if (ins) await audit({ userId: null, action: 'qa_keys_imported', entityType: 'game', entityId: r.game_id, details: { added: ins, messageId: r.id } }, c);
      return ins;
    });
    added += n;
    skipped += Object.values(skip).reduce((a, b) => a + (b ?? 0), 0);
    for (const why of ['nem_mukodik', 'masik_jatek'] as const) if (skip[why]) ask.set(r.name, (ask.get(r.name) ?? new Set()).add(why));
  }
  if (done.size) {
    const list = [...done.values()].map((d) => `${d.name}: ${[...d.platforms].map(([p, n]) => `${n} kulcs (${PLATFORM_LABEL[p] ?? p})`).join(', ')}${d.old ? ' – régebbi levélből, lehet, hogy már beváltották' : ''}`);
    await notifyManagers('Tesztkulcs érkezett – a kulcstárba tettem', `${list.slice(0, 3).join('; ')}${list.length > 3 ? ` és még ${list.length - 3} játék` : ''}. A tesztelő kiosztását a Tesztelés oldalon találod.`, '/teszteles#javasolt');
  }
  if (ask.size) {
    const list = [...ask].map(([name, why]) => `${name}: ${[...why].map((w) => SKIP_LABEL[w]).join(', ')}`);
    await notifyManagers('Kulcs a levélben – nézd meg', `Nem tettem a kulcstárba. ${list.slice(0, 3).join('; ')}${list.length > 3 ? ` és még ${list.length - 3} játék` : ''}.`, '/teszteles#kulcstar');
  }
  return { added, skipped, undone };
}

/** A „Tesztelésre javasolt” sor szövege átvett kulcsnál. */
export const importedNote = (n: number, old: boolean) => `A levélben érkezett ${n === 1 ? 'kulcs' : `${n} kulcs`} már a kulcstárban van.${old ? ' Régebbi levélből jött: lehet, hogy már beváltották.' : ''}`;

/** Az átvett kulcsok száma levelenként (a „Tesztelésre javasolt” szövegéhez). */
export async function importedCount(messageId: string): Promise<number> {
  return (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_keys WHERE source_message_id = $1 AND status <> 'visszavonva'`, [messageId]))!.n;
}
