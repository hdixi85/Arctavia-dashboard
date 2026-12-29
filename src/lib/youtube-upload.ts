import { readRange } from './r2';
import { YT_API, YtError } from './youtube-account';

/**
 * Videó feltöltése a YouTube-ra, darabokban, megszakítás után folytatva. Hivatalos leírás: developers.google.com/youtube/v3/guides/using_resumable_upload_protocol
 * (a darab 256 KB többszöröse, az utolsó kivételével; állapot: üres PUT „bytes *\/TELJES”; 404: a feltöltés címe lejárt).
 */
export const CHUNK = 8 * 1024 * 1024;
const START = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=true';
/** kesz: kint van · szunet: a következő körben innen folytatjuk · ujra: lejárt a feltöltés, de biztosan nincs kint · hiba: végleges · bizonytalan: nem tudni, kint van-e */
export type StepResult = { kind: 'kesz'; id: string; privacy: string | null } | { kind: 'szunet' } | { kind: 'ujra' } | { kind: 'hiba'; text: string } | { kind: 'bizonytalan'; text: string };
export type UploadInput = { token: string; key: string; size: number; type: string; title: string; description: string; privacy: 'public' | 'unlisted'; session: string | null; lastSent: boolean;
  onSession: (url: string) => Promise<void>; onSent: (bytes: number) => Promise<void>; before: (last: boolean) => Promise<boolean> };

const send = async (url: string, init: RequestInit, ms: number) => { try { return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(ms) }); } catch { throw new YtError('A YouTube most nem érhető el.', 'halozat'); } };
const REASON: Record<string, string> = {
  quotaExceeded: 'Mára elfogyott a YouTube-feltöltési keret.', uploadLimitExceeded: 'A csatorna mára elérte a YouTube feltöltési határát.', youtubeSignupRequired: 'Ehhez a Google-fiókhoz nincs YouTube-csatorna.',
  invalidTitle: 'A YouTube nem fogadta el a címet.', invalidDescription: 'A YouTube nem fogadta el a szöveget.', forbidden: 'A YouTube nem engedte a feltöltést ezzel a fiókkal.', insufficientPermissions: 'A YouTube-kapcsolatból hiányzik a feltöltés joga. Kösd össze újra.',
};
async function refused(r: Response): Promise<{ kind: 'hiba'; text: string }> {
  const j = (await r.json().catch(() => null)) as { error?: { errors?: { reason?: string }[] } } | null, why = j?.error?.errors?.[0]?.reason ?? '';
  return { kind: 'hiba', text: REASON[why] ?? `A YouTube elutasította a feltöltést (HTTP ${r.status}${/^\w{3,60}$/.test(why) ? `, ${why}` : ''}).` };
}
const retryable = (s: number) => s === 401 || s === 408 || s === 429 || s >= 500;
async function done(r: Response): Promise<StepResult> {
  const j = (await r.json().catch(() => null)) as { id?: string; status?: { privacyStatus?: string } } | null;
  return j?.id && /^[\w-]{11}$/.test(j.id) ? { kind: 'kesz', id: j.id, privacy: j.status?.privacyStatus ?? null } : { kind: 'bizonytalan', text: 'A YouTube átvette a videót, de nem adta meg az azonosítóját. Nézd meg a YouTube Stúdióban, és másold be a linkjét.' };
}
/** A „Range: bytes=0-N” fejlécből: hány bájt van már ott. Nincs fejléc = semmi. */
const have = (r: Response) => { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? ''); return m ? Number(m[1]) + 1 : 0; };
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

export async function uploadVideo(o: UploadInput): Promise<StepResult> {
  let url = o.session, at = 0, last = o.lastSent;
  if (url) {
    const r = await send(url, { method: 'PUT', headers: { ...auth(o.token), 'content-range': `bytes */${o.size}`, 'content-length': '0' } }, 30_000);
    if (r.status === 200 || r.status === 201) return done(r);
    if (r.status === 404 || r.status === 410) return last ? { kind: 'bizonytalan', text: 'A feltöltés végén megszakadt a kapcsolat, és nem tudni, kint van-e. Nézd meg a YouTube Stúdióban.' } : { kind: 'ujra' };
    if (retryable(r.status)) throw new YtError(`A YouTube most nem válaszolt rendesen (HTTP ${r.status}).`, 'halozat', r.status);
    if (r.status !== 308) return last ? { kind: 'bizonytalan', text: 'A YouTube nem mondta meg, kint van-e a videó. Nézd meg a YouTube Stúdióban.' } : refused(r);
    at = have(r);
  } else {
    if (!(await o.before(false))) return { kind: 'szunet' };
    const r = await send(START, { method: 'POST', headers: { ...auth(o.token), 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(o.size), 'x-upload-content-type': o.type },
      body: JSON.stringify({ snippet: { title: o.title, description: o.description, categoryId: '20' }, status: { privacyStatus: o.privacy, selfDeclaredMadeForKids: false } }) }, 60_000);
    if (retryable(r.status)) throw new YtError(`A YouTube most nem válaszolt rendesen (HTTP ${r.status}).`, 'halozat', r.status);
    const loc = r.headers.get('location');
    if (r.status !== 200 || !loc) return refused(r);
    const u = new URL(loc);
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.googleapis.com')) return { kind: 'hiba', text: 'A YouTube szokatlan feltöltési címet adott, ezért nem küldtem ki.' };
    url = loc;
    await o.onSession(url);
  }
  while (at < o.size) {
    const to = Math.min(at + CHUNK, o.size), final = to === o.size;
    const part = await readRange(o.key, at, to);
    if (part.length !== to - at) throw new YtError('A videótár nem adta vissza a teljes darabot.', 'halozat');
    if (!(await o.before(final))) return { kind: 'szunet' };
    if (final) last = true;
    const r = await send(url, { method: 'PUT', headers: { ...auth(o.token), 'content-type': o.type, 'content-range': `bytes ${at}-${to - 1}/${o.size}` }, body: new Uint8Array(part) }, 180_000);
    if (r.status === 200 || r.status === 201) return done(r);
    if (r.status === 308) { const next = have(r); if (next <= at) throw new YtError('A YouTube nem vette át a darabot.', 'halozat'); at = next; await o.onSent(at); continue; }
    if (retryable(r.status)) throw new YtError(`A YouTube most nem válaszolt rendesen (HTTP ${r.status}).`, 'halozat', r.status);
    if (r.status === 404 || r.status === 410) return last ? { kind: 'bizonytalan', text: 'A feltöltés végén megszakadt a kapcsolat, és nem tudni, kint van-e. Nézd meg a YouTube Stúdióban.' } : { kind: 'ujra' };
    return last ? { kind: 'bizonytalan', text: 'A YouTube az utolsó darabnál hibát jelzett, és nem tudni, kint van-e. Nézd meg a YouTube Stúdióban.' } : refused(r);
  }
  // minden bájt ott van, de a végső válasz nem jött meg: a következő kör megkérdezi az állapotát
  throw new YtError('A YouTube még dolgozza fel a feltöltést.', 'halozat');
}

/** null: most nem tudni (később újra). */
export async function videoState(token: string, id: string): Promise<{ missing: boolean; privacy: string | null; rejected: string | null } | null> {
  const r = await send(`${YT_API}/videos?part=status&id=${encodeURIComponent(id)}`, { headers: auth(token) }, 20_000);
  if (!r.ok) return null;
  const s = ((await r.json().catch(() => ({}))) as { items?: { status?: { privacyStatus?: string; uploadStatus?: string; rejectionReason?: string; failureReason?: string } }[] }).items;
  if (!Array.isArray(s)) return null;
  const x = s[0]?.status;
  return { missing: !s.length, privacy: x?.privacyStatus ?? null, rejected: x?.uploadStatus === 'rejected' || x?.uploadStatus === 'failed' ? x.rejectionReason ?? x.failureReason ?? 'ismeretlen ok' : null };
}
