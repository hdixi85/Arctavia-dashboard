import { createHash, createHmac } from 'node:crypto';

/**
 * Videótár: Cloudflare R2, S3-kompatibilis felület (Dani 2026-12-29: „az R2 jó”). Aláírt, rövid életű linkekkel dolgozunk, külön csomag nélkül (AWS SigV4, query-aláírás).
 * Hivatalos leírás: developers.cloudflare.com/r2/api/s3/presigned-urls – GET / HEAD / PUT / DELETE, régió: „auto”, legfeljebb 7 nap.
 * Az EU-s vödör külön címen él (…eu.r2.cloudflarestorage.com). A kulcs csak a szerver környezetében van.
 */
export class R2Error extends Error { constructor(m: string, public status = 0) { super(m); this.name = 'R2Error'; } }
type Conf = { base: string; bucket: string; id: string; secret: string };

/** Csak a gépen belüli próbához (e2e): más tárhelycím kizárólag 127.0.0.1 lehet. */
const localTest = () => { const e = process.env.R2_TEST_ENDPOINT; return e && /^http:\/\/127\.0\.0\.1:\d+$/.test(e) ? e : null; };
export function r2Conf(): Conf | null {
  const e = process.env, acc = (e.R2_ACCOUNT_ID ?? '').trim(), id = (e.R2_ACCESS_KEY_ID ?? '').trim(), secret = (e.R2_SECRET_ACCESS_KEY ?? '').trim(), bucket = (e.R2_BUCKET ?? '').trim();
  const local = localTest();
  if (!id || !secret || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || (!local && !/^[0-9a-f]{32}$/i.test(acc))) return null;
  return { base: local ?? `https://${acc.toLowerCase()}${e.R2_JURISDICTION === 'default' ? '' : '.eu'}.r2.cloudflarestorage.com`, bucket, id, secret };
}
export const r2Ready = () => r2Conf() !== null;
/** Mi hiányzik a beállításból (a felületnek; értéket soha nem ad vissza). */
export function r2Missing(): string[] {
  const v = (k: string) => (process.env[k] ?? '').trim(), out = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].filter((k) => !v(k));
  // megvan, de biztosan rossz (pl. a teljes cím van beírva az azonosító helyett)
  if (v('R2_ACCOUNT_ID') && !localTest() && !/^[0-9a-f]{32}$/i.test(v('R2_ACCOUNT_ID'))) out.push('R2_ACCOUNT_ID (hibás: 32 jel kell, csak számok és a–f betűk)');
  if (v('R2_BUCKET') && !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(v('R2_BUCKET'))) out.push('R2_BUCKET (hibás: a vödör neve kell, kisbetűkkel)');
  return out;
}

const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (k: string | Buffer, s: string) => createHmac('sha256', k).update(s).digest();
/** AWS SigV4 query-aláírás. `headers`: az aláírásba kötött fejlécek (a hívónak pontosan ezeket kell küldenie). */
export function signUrl(o: { method: string; url: string; id: string; secret: string; region: string; service?: string; expires: number; now: Date; headers?: Record<string, string>; query?: Record<string, string> }): string {
  const u = new URL(o.url), amz = o.now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8), service = o.service ?? 's3';
  const h: Record<string, string> = { host: u.host, ...Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v.trim()])) };
  const names = Object.keys(h).sort(), signed = names.join(';'), scope = `${day}/${o.region}/${service}/aws4_request`;
  const q: Record<string, string> = { ...o.query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${o.id}/${scope}`, 'X-Amz-Date': amz, 'X-Amz-Expires': String(o.expires), 'X-Amz-SignedHeaders': signed };
  const qs = Object.keys(q).map((k) => [enc(k), enc(q[k])]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => x.join('=')).join('&');
  const canonical = [o.method, u.pathname, qs, ...names.map((n) => `${n}:${h[n]}`), '', signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', amz, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secret}`, day), o.region), service), 'aws4_request');
  return `${u.origin}${u.pathname}?${qs}&X-Amz-Signature=${createHmac('sha256', key).update(toSign).digest('hex')}`;
}

export function presign(method: 'GET' | 'HEAD' | 'PUT' | 'DELETE', key: string, expires: number, o: { contentType?: string; downloadAs?: string; now?: Date } = {}): string {
  const c = r2Conf();
  if (!c) throw new R2Error('A videótár még nincs beállítva.');
  return signUrl({ method, url: `${c.base}/${c.bucket}/${key.split('/').map(enc).join('/')}`, id: c.id, secret: c.secret, region: 'auto', expires, now: o.now ?? new Date(),
    headers: o.contentType ? { 'content-type': o.contentType } : undefined,
    query: o.downloadAs ? { 'response-content-disposition': `attachment; filename="${o.downloadAs.replace(/[^\w.-]+/g, '_')}"` } : undefined });
}

async function call(method: 'GET' | 'HEAD' | 'PUT' | 'DELETE', key: string, init: RequestInit = {}, ms = 30_000, contentType?: string): Promise<Response> {
  let r: Response;
  // az aláírt cím soha nem kerül hibaüzenetbe vagy naplóba
  try { r = await fetch(presign(method, key, 300, { contentType }), { ...init, method, headers: { ...(contentType ? { 'content-type': contentType } : {}), ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(ms) }); }
  catch { throw new R2Error('A videótár most nem érhető el.'); }
  if (r.status === 403) throw new R2Error('A videótár elutasította a kérést – rossz kulcs, vödörnév vagy jogosultság.', 403);
  return r;
}
export type Head = { size: number; etag: string; type: string };
/** null: nincs ilyen fájl. */
export async function headFile(key: string): Promise<Head | null> {
  const r = await call('HEAD', key);
  if (r.status === 404) return null;
  if (!r.ok) throw new R2Error(`A videótár hibát adott (HTTP ${r.status}).`, r.status);
  return { size: Number(r.headers.get('content-length') ?? 0), etag: (r.headers.get('etag') ?? '').replace(/^W\/|"/g, ''), type: r.headers.get('content-type') ?? '' };
}
/** A fájl egy darabja; `to` már nincs benne. */
export async function readRange(key: string, from: number, to: number): Promise<Buffer> {
  const r = await call('GET', key, { headers: { range: `bytes=${from}-${to - 1}` } }, 60_000);
  if (r.status !== 206 && !(r.status === 200 && from === 0)) throw new R2Error(`A videótár nem adta vissza a fájlt (HTTP ${r.status}).`, r.status);
  let b: Buffer;
  try { b = Buffer.from(await r.arrayBuffer()); } catch { throw new R2Error('A videótár közben megszakította a letöltést.'); }
  return b.subarray(0, to - from);
}
export async function deleteFile(key: string): Promise<void> {
  const r = await call('DELETE', key);
  await r.body?.cancel().catch(() => {});
  if (!r.ok && r.status !== 404) throw new R2Error(`A videótár nem törölte a fájlt (HTTP ${r.status}).`, r.status);
}
/** „Kapcsolat ellenőrzése”: kis próbafájl írása, visszaolvasása, törlése. */
export async function checkR2(): Promise<void> {
  const key = `proba/${Date.now()}.txt`, text = 'arctavia-proba';
  const p = await call('PUT', key, { body: text }, 20_000, 'text/plain');
  if (p.status === 404) throw new R2Error('Nincs ilyen nevű vödör ezen a tárhelyen. Nézd meg az R2_BUCKET nevet, és hogy a vödör EU-s-e.');
  if (!p.ok) throw new R2Error(`Az írás nem sikerült (HTTP ${p.status}).`, p.status);
  const back = (await readRange(key, 0, text.length)).toString('utf8');
  await deleteFile(key);
  if (back !== text) throw new R2Error('A visszaolvasott próbafájl nem egyezik.');
}
/** A vödör CORS-beállítása: a böngésző csak innen, csak feltöltésre használhatja (hivatalos forma: R2 → Settings → CORS Policy → JSON). */
export const corsJson = (origin: string) => JSON.stringify([{ AllowedOrigins: [origin], AllowedMethods: ['PUT'], AllowedHeaders: ['Content-Type'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3600 }], null, 2);

/** Videófájl-e a tartalma szerint (az első bájtokból; a fájlnév és a bemondott típus nem bizonyíték). */
export function looksLikeVideo(b: Buffer): boolean {
  if (b.length < 12) return false;
  const box = b.toString('latin1', 4, 8);
  return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(box) || b.readUInt32BE(0) === 0x1a45dfa3;   // MP4 / MOV · WebM
}
