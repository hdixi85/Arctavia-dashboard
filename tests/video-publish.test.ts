import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { addEvent, addProfile, gameMarketing, ingestMarketing, MarketingIngest, marketingForChat, marketingTick, packageAction, requestPackage, updateProfile } from '@/lib/marketing-plan';
import { claudeAgreement, DecideInput, decideVideo, gameVideos, ingestVideos, reviewsLeft, VideoIngest, videosForChat, videosOpen } from '@/lib/marketing-video';
import { agreement, CRITERIA, uploadType, WEEKLY_REVIEWS } from '@/lib/marketing-video-shared';
import { apiDenied } from '@/lib/permissions';
import { checkR2, corsJson, looksLikeVideo, presign, r2Missing, r2Ready, signUrl } from '@/lib/r2';
import { setSecret } from '@/lib/secrets';
import { isStopped, setStop } from '@/lib/stops';
import { beginUpload, completeUpload, fileUrl, mediaTick, UploadInput } from '@/lib/video-store';
import { codedLink, ModeInput, pubAction, publishTick, QueueInput, queueVideo, setDailyMax, setVideoMode } from '@/lib/video-publish';
import { gamePublications, importLinks, ingestWhys, lessonsOf, parseLinkTable, whysForChat, whyTick } from '@/lib/video-results';
import { waitingItems } from '@/lib/waiting';
import { resetYtCache } from '@/lib/youtube-account';
import { CHUNK } from '@/lib/youtube-upload';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Videós terv (Dani 2026-12-29): feltöltés, jóváhagyás, kitétel, eredmény. A tárhely és a YouTube utánzat; kifelé semmi nem megy. */
describe('tiszta szabályok', () => {
  it('aláírás: az AWS hivatalos próbavektora', () => {
    const u = signUrl({ method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', expires: 86400, now: new Date('2013-05-24T00:00:00Z') });
    expect(new URL(u).searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });
  it('videó-felismerés tartalom szerint, típus a névből', () => {
    expect(looksLikeVideo(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom0000')]))).toBe(true);
    expect(looksLikeVideo(Buffer.from('<html><body>hello</body>'))).toBe(false);
    expect(uploadType('IMG_1.MOV', '')).toBe('video/quicktime');
    expect(uploadType('a.exe', '')).toBeNull();
  });
  it('link a poszt jelével; más bolt linkje változatlan', () => {
    expect(codedLink('https://store.steampowered.com/app/77/', 'youtube', 'v0123456789')).toBe('https://store.steampowered.com/app/77/?utm_source=youtube&utm_medium=social&utm_campaign=video&utm_content=v0123456789');
    expect(codedLink(null, 'youtube', 'x')).toBe('');
  });
  it('egyezés: 20 videó, 90%, súlyos tévedés nélkül', () => {
    const r = (n: number, bad: number, serious = false) => agreement([...Array(n)].map((_, i) => ({ verdict: 'mehet' as const, human: i < bad ? 'nem' as const : 'igen' as const, serious: serious && i === 0 })));
    expect(r(20, 2)).toMatchObject({ pct: 90, ready: true });
    expect(r(20, 3).ready).toBe(false);
    expect(r(19, 0).ready).toBe(false);
    expect(r(40, 1, true).ready).toBe(false);
  });
  it('táblázat: sorok összeadva, több névalak, ismeretlen fejlécnél kiírja, mit lát', () => {
    const m = (c: string) => (/^v[0-9a-f]{10}$/.test(c) ? c : null);
    const csv = 'UTM report\n"utm_source","utm_content","Total Visits","Wishlists","Purchases"\n"youtube","v0123456789","1,200","30","4"\n"youtube","v0123456789","100","5","0"\n"x","","9","1","1"';
    expect(parseLinkTable(csv, m)).toMatchObject({ rows: [{ code: 'v0123456789', visits: 1300, wishlists: 35, purchases: 4, activations: null }], other: 1 });
    expect(parseLinkTable('Link\tTotal clicks\tConversions\nv0123456789\t55\t3', m).rows[0]).toMatchObject({ visits: 55, purchases: 3, wishlists: null });
    expect(() => parseLinkTable('alma,korte\n1,2', m)).toThrow(/alma,korte/);
  });
  it('jogosultság: videót csak Admin / Csapattag lát', () => {
    const who = (role: string) => ({ id: 'x', role, areas: null }) as never;
    for (const p of ['/api/media/abc', '/api/marketing/uploads/abc']) { expect(apiDenied(who('csapattag'), 'GET', p)).toBeNull(); for (const r of ['kozremukodo', 'olvaso', 'tesztelo']) expect(apiDenied(who(r), 'GET', p), `${r} ${p}`).not.toBeNull(); }
    expect(apiDenied(who('csapattag'), 'POST', '/api/settings/video')).not.toBeNull();
  });
});

describe('adatbázis', () => {
  const ENV = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'kulcs', R2_SECRET_ACCESS_KEY: 'titok', R2_BUCKET: 'proba-videok', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec' };
  const saved: Record<string, string | undefined> = {}, realFetch = globalThis.fetch;
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' }, game = '';
  const files = new Map<string, Buffer>();
  /** YouTube-utánzat: mennyi bájt érkezett, hányszor indult feltöltés, és mit rontson el. */
  const yt = { sessions: 0, got: 0, done: 0, meta: null as null | { snippet: { title: string; description: string }; status: { privacyStatus: string } }, bytes: [] as Buffer[], fail: null as null | ((url: string, init: RequestInit) => Response | 'network' | null), privacy: 'public', token: 0, grant: true, gone: false };
  const md5 = (b: Buffer) => `e${b.length}-${b[b.length - 1]}`;
  const video = (n = 3000, last = 7) => { const b = Buffer.alloc(n, 1); b.writeUInt32BE(24, 0); b.write('ftypisom', 4, 'latin1'); b[n - 1] = last; return b; };
  const fake = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input), u = new URL(url), method = init.method ?? 'GET', h = new Headers(init.headers);
    if (u.hostname.endsWith('.r2.cloudflarestorage.com')) {
      expect(u.hostname).toBe(`${'a'.repeat(32)}.eu.r2.cloudflarestorage.com`);
      const key = decodeURIComponent(u.pathname.replace('/proba-videok/', '')), f = files.get(key);
      if (method === 'PUT') { files.set(key, Buffer.from(String(init.body))); return new Response(''); }
      if (method === 'DELETE') { files.delete(key); return new Response(null, { status: 204 }); }
      if (!f) return new Response(null, { status: 404 });
      if (method === 'HEAD') return new Response(null, { headers: { 'content-length': String(f.length), etag: `"${md5(f)}"` } });
      const m = /bytes=(\d+)-(\d+)/.exec(h.get('range') ?? '')!;
      return new Response(new Uint8Array(f.subarray(Number(m[1]), Number(m[2]) + 1)), { status: 206 });
    }
    if (u.hostname === 'oauth2.googleapis.com') { yt.token++; return yt.grant ? Response.json({ access_token: 'tok', expires_in: 3600 }) : Response.json({ error: 'invalid_grant' }, { status: 400 }); }
    if (u.hostname === 'www.googleapis.com') {
      const bad = yt.fail?.(url, init);
      if (bad === 'network') throw new TypeError('fetch failed');
      if (bad) return bad;
      if (u.pathname.endsWith('/youtube/v3/videos') && method === 'GET') return Response.json({ items: yt.gone ? [] : [{ status: { privacyStatus: yt.privacy, uploadStatus: 'processed' } }] });
      if (method === 'POST') { yt.sessions++; yt.got = 0; yt.bytes = []; yt.meta = JSON.parse(String(init.body)); return new Response('', { headers: { location: `https://www.googleapis.com/upload/youtube/v3/videos?upload_id=s${yt.sessions}` } }); }
      const total = Number(/\/(\d+)$/.exec(h.get('content-range')!)![1]), ok = () => { yt.done++; return Response.json({ id: `vid${String(yt.done).padStart(8, '0')}`, status: { privacyStatus: yt.privacy } }, { status: 201 }); };
      const more = () => new Response(null, { status: 308, headers: yt.got ? { range: `bytes=0-${yt.got - 1}` } : {} });
      if (h.get('content-range')!.startsWith('bytes */')) return yt.got >= total ? ok() : more();
      const b = Buffer.from(init.body as Uint8Array);
      expect(Number(/bytes (\d+)-/.exec(h.get('content-range')!)![1])).toBe(yt.got);
      yt.bytes.push(b); yt.got += b.length;
      return yt.got >= total ? ok() : more();
    }
    throw new Error(`váratlan kérés: ${u.hostname}`);
  };
  beforeAll(() => { for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; } });
  afterAll(async () => { for (const k of Object.keys(ENV)) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; await closePool(); });
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false); await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    files.clear(); Object.assign(yt, { sessions: 0, got: 0, done: 0, meta: null, bytes: [], fail: null, privacy: 'public', token: 0, grant: true, gone: false }); resetYtCache();
    globalThis.fetch = fake as typeof fetch;
    game = await createGame({ name: 'Orbit Dash', origin: 'kezi' });
    await addProfile({ gameId: game, steamUrl: '' }, admin);
    await q(`UPDATE marketing_profiles SET ai_pending = false, store_facts = $2 WHERE game_id = $1`, [game, JSON.stringify({ url: 'https://store.steampowered.com/app/77/', name: 'Orbit Dash', description: 'Fast arena shooter.', genres: ['Action'], releaseText: null, comingSoon: true, news: [] })]);
    await updateProfile(game, { audience: 'VR', tone: 'lendületes', usp: 'gyors', channels: ['youtube', 'tiktok', 'reddit'], postsPerWeek: 3, rightsOk: true, claims: [{ text: 'Up to 4 players in co-op', ok: true }] }, admin);
    await q(`INSERT INTO marketing_assets (game_id, kind, title, url, rights_ok) VALUES ($1, 'kep', 'Kép', 'https://example.com/a.png', true)`, [game]);
    await updateProfile(game, { status: 'aktiv' }, admin);
    await setSecret('youtube', { refreshToken: 'r', channelId: 'c', title: 'Orbit Channel', connectedAt: new Date().toISOString() }, admin.id);
  }, 30_000);
  afterEach(() => { globalThis.fetch = realFetch; });

  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  const pub = async (id: string) => (await q1<{ status: string; error: string; note: string; external_id: string | null; post_id: string | null; session_enc: string; sent_bytes: string; attempts: number; code: string; title: string; link: string; source: string; scheduled_at: string; lease_until: string | null }>(`SELECT * FROM video_publications WHERE id = $1`, [id]))!;
  const upload = async (o: { data?: Buffer; title?: string; channel?: string } = {}) => {
    const data = o.data ?? video(), u = await beginUpload(game, UploadInput.parse({ name: 'klip.mp4', size: data.length, type: 'video/mp4', title: o.title ?? 'Belépő jelenet', channel: o.channel ?? 'youtube' }), team);
    files.set(decodeURIComponent(new URL(u.url).pathname.replace('/proba-videok/', '')), data);
    return { ...u, videoId: (await completeUpload(u.id, team)).videoId };
  };
  const review = (id: string, o: Record<string, unknown> = {}) => ingestVideos(VideoIngest.parse({ videos: [{ id, measures: { durationS: 30, width: 1080, height: 1920, fps: 60, cuts: 11, longestShotS: 5, firstActionS: 0.5, hasSubtitles: true, hasAudio: true, lufs: -14 },
    scores: Object.fromEntries(CRITERIA.map((c) => [c.key, { points: c.max, why: 'Ezt láttam.' }])), diagnosis: 'Gyors, érthető kezdés.', promise: 'Lendületes lövöldözés.', hookType: 'akcio', tags: ['harc'], segments: [], fixes: [], hooks: [], title: 'Breach the room', caption: 'Clear every corner with up to 4 friends.', risks: '', critical: '', changes: '', uncertain: '', themes: [], ...o }] }));
  const approved = async (o: Parameters<typeof upload>[0] = {}) => { const u = await upload(o); expect((await review(u.videoId)).rejected).toEqual([]); await decideVideo(u.videoId, DecideInput.parse({ decision: 'igen', rightsOk: true }), admin, 'https://desk.example'); return u; };
  const queue = (id: string, o: Record<string, unknown> = {}) => queueVideo(id, QueueInput.parse({ channel: 'youtube', title: 'Breach the room', body: 'Clear every corner with up to 4 friends.', ...o }), admin);

  it('feltöltés: a cím aláírt és típushoz kötött; csonka, nem videó, hiányzó fájl nem jut tovább; kétszeri „kész” egy videó', async () => {
    expect(r2Ready()).toBe(true); expect(r2Missing()).toEqual([]);
    await checkR2(); expect(files.size).toBe(0);
    const u = await upload();
    expect(new URL(u.url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect((await completeUpload(u.id, team)).videoId).toBe(u.videoId);
    expect(await q1(`SELECT count(*)::int AS n FROM marketing_videos`)).toEqual({ n: 1 });
    expect(await q1(`SELECT status, file_url, kind FROM marketing_videos`)).toEqual({ status: 'claude_nezi', file_url: `videotar:${u.id}`, kind: 'uj' });
    const start = (size: number) => beginUpload(game, UploadInput.parse({ name: 'b.mp4', size, type: 'video/mp4', title: 'Másik', channel: 'youtube' }), team), key = (x: { url: string }) => decodeURIComponent(new URL(x.url).pathname.replace('/proba-videok/', ''));
    const none = await start(3000); expect((await err(completeUpload(none.id, team)))?.code).toBe('MISSING');
    const short = await start(5000); files.set(key(short), video(3000)); expect((await err(completeUpload(short.id, team)))?.message).toMatch(/nem lett teljes/); expect(files.has(key(short))).toBe(false);
    const html = await start(30); files.set(key(html), Buffer.from('<html><body>hello</body></html'.padEnd(30))); expect((await err(completeUpload(html.id, team)))?.message).toMatch(/nem videó/);
    expect((await err(start(400_000_001)))?.message).toMatch(/túl nagy/);
    expect((await err(beginUpload(game, UploadInput.parse({ name: 'b.mp4', size: 5, title: 'Másik', channel: 'youtube' }), { id: team.id, role: 'olvaso' })))?.code).toBe('FORBIDDEN');
    expect(await fileUrl(u.id, true)).toContain('response-content-disposition');
    expect(presign('GET', 'x', 60)).not.toContain('titok');
    expect(JSON.parse(corsJson('https://desk.example'))[0].AllowedOrigins).toEqual(['https://desk.example']);
  });
  it('ha az oldalt közben bezárták: a megérkezett fájlból videó lesz, a félbemaradt lezárul és szólunk', async () => {
    const mk = (t: string) => beginUpload(game, UploadInput.parse({ name: 'b.mp4', size: 3000, type: 'video/mp4', title: t, channel: 'youtube' }), team);
    const a = await mk('Megjött'), b = await mk('Elveszett');
    files.set(decodeURIComponent(new URL(a.url).pathname.replace('/proba-videok/', '')), video());
    expect(await mediaTick()).toEqual({ finished: 0, failed: 0, deleted: 0 });
    expect(await mediaTick(new Date(Date.now() + 4 * 3600_000))).toEqual({ finished: 1, failed: 1, deleted: 0 });
    expect(await q1(`SELECT title FROM marketing_videos`)).toEqual({ title: 'Megjött' });
    expect(await q1(`SELECT status FROM media_files WHERE id = $1`, [b.id])).toEqual({ status: 'hiba' });
    expect(await q1(`SELECT count(*)::int > 0 AS ok FROM notifications WHERE title LIKE '%feltöltése nem sikerült%'`)).toEqual({ ok: true });
  });
  it('heti 10 átnézés, a többi sorban vár; a Claude aláírt, két óráig élő címet kap', async () => {
    for (let i = 0; i < 12; i++) await upload({ title: `Klip ${i}`, data: video(3000, i) });
    expect(await reviewsLeft()).toBe(WEEKLY_REVIEWS);
    const first = await videosForChat();
    expect(first.videos.length).toBeGreaterThan(0);
    expect(JSON.stringify(first.videos)).toContain('X-Amz-Expires=7200');
    for (let i = 0; i < 10; i++) { const v = (await videosForChat()).videos[0]; expect((await review(v.id)).rejected).toEqual([]); }
    expect(await reviewsLeft()).toBe(0);
    expect((await videosForChat()).videos).toEqual([]);
    expect(await videosOpen()).toBe(0);
    expect(await reviewsLeft(new Date(Date.now() + 8 * 86_400_000))).toBe(WEEKLY_REVIEWS);
  });
  it('jóváhagyás: kívülálló csapattag nem, jogi pipával; eltérésnél indok; az első döntés számít a mérésben', async () => {
    const u = await upload();
    expect((await err(decideVideo(u.videoId, DecideInput.parse({ decision: 'igen', rightsOk: true }), admin, 'https://d')))?.message).toMatch(/még nem nézte át/);
    await review(u.videoId);
    expect((await err(decideVideo(u.videoId, DecideInput.parse({ decision: 'igen', rightsOk: true }), team, 'https://d')))?.code).toBe('FORBIDDEN');
    expect((await err(decideVideo(u.videoId, DecideInput.parse({ decision: 'igen' }), admin, 'https://d')))?.code).toBe('RIGHTS');
    expect((await err(decideVideo(u.videoId, DecideInput.parse({ decision: 'nem' }), admin, 'https://d')))?.code).toBe('NOTE');
    expect((await waitingItems(admin as never)).find((x) => x.key === 'video')).toMatchObject({ n: 1, href: `/marketing/${game}?n=videok` });
    expect((await waitingItems(team as never)).find((x) => x.key === 'video')).toBeUndefined();
    await decideVideo(u.videoId, DecideInput.parse({ decision: 'nem', note: 'Rossz zene', serious: true }), admin, 'https://d');
    expect(await q1(`SELECT count(*)::int AS n FROM marketing_assets WHERE video_id IS NOT NULL`)).toEqual({ n: 0 });
    await decideVideo(u.videoId, DecideInput.parse({ decision: 'igen', rightsOk: true }), admin, 'https://d');
    expect(await claudeAgreement()).toMatchObject({ n: 1, same: 0, serious: 1 });
    expect(await q1(`SELECT source, rights_ok, url FROM marketing_assets WHERE video_id = $1`, [u.videoId])).toEqual({ source: 'videotar', rights_ok: true, url: `https://d/api/media/${u.id}` });
  });

  it('jóváhagyás: a játék felelős marketingese is, de az admin elutasítását nem írhatja felül, és kitenni nem tud', async () => {
    const yes = DecideInput.parse({ decision: 'igen', rightsOk: true }), no = DecideInput.parse({ decision: 'nem', note: 'Rossz zene' });
    const wait = async (u: unknown) => (await waitingItems(u as never)).find((x) => x.key === 'video');
    const u = await upload(); await review(u.videoId);
    await updateProfile(game, { ownerId: team.id }, admin);
    expect(await wait(team)).toMatchObject({ n: 1, href: `/marketing/${game}?n=videok` });
    expect(await wait(admin)).toMatchObject({ n: 1 });
    await decideVideo(u.videoId, yes, team, 'https://d');
    expect(await q1(`SELECT human, human_by FROM marketing_videos WHERE id = $1`, [u.videoId])).toEqual({ human: 'igen', human_by: team.id });
    expect((await gameVideos(game)).videos[0]).toMatchObject({ human: 'igen', human_admin: false, human_name: expect.any(String) });
    // az admin megtudja, mert kitenni csak ő tud
    expect(await q(`SELECT user_id, body FROM notifications WHERE title LIKE '%marketinges jóváhagyott%'`)).toEqual([{ user_id: admin.id, body: expect.stringContaining('Kiteheted.') }]);
    expect((await err(queueVideo(u.videoId, QueueInput.parse({ channel: 'youtube', title: 'Breach the room', body: 'Clear it.' }), team)))?.code).toBe('FORBIDDEN');
    const p = await queue(u.videoId);
    // az admin visszavonja → a marketinges már nem engedheti ki újra, az admin igen
    await decideVideo(u.videoId, no, admin, 'https://d');
    expect((await pub(p)).status).toBe('visszavonva');
    expect((await err(decideVideo(u.videoId, yes, team, 'https://d')))?.message).toMatch(/admin elutasította/);
    await decideVideo(u.videoId, yes, admin, 'https://d');
    // a saját elutasítását a marketinges is megváltoztathatja
    await decideVideo(u.videoId, no, team, 'https://d'); await decideVideo(u.videoId, yes, team, 'https://d');
    // ha már nem ő a felelős, nem dönthet, és nem is várja semmi
    await updateProfile(game, { ownerId: null }, admin);
    expect((await err(decideVideo(u.videoId, no, team, 'https://d')))?.code).toBe('FORBIDDEN');
    const w = await upload({ title: 'Másik', data: video(3000, 3) }); await review(w.videoId);
    expect(await wait(team)).toBeUndefined();
    expect((await err(decideVideo(w.videoId, yes, { id: team.id, role: 'kozremukodo' }, 'https://d')))?.code).toBe('FORBIDDEN');
  });

  it('YouTube-kitétel: jóváhagyás nélkül nem; jóváhagyva kimegy, bekerül a Tartalmakba, kétszer nem megy', async () => {
    const raw = await upload();
    await review(raw.videoId);
    expect((await err(queue(raw.videoId)))?.message).toMatch(/nem hagyta jóvá/);
    expect((await err(queueVideo(raw.videoId, QueueInput.parse({ channel: 'youtube', body: 'x' }), team)))?.code).toBe('FORBIDDEN');
    await decideVideo(raw.videoId, DecideInput.parse({ decision: 'igen', rightsOk: true }), admin, 'https://d');
    for (const [o, re] of [[{ body: 'Now with 90 weapons.' }, /90/], [{ title: '' }, /cím/], [{ body: 'See https://x.example' }, /linket/], [{ title: 'a < b' }, /< vagy >/], [{ body: 'Hi {{name}}' }, /kitöltendő/], [{ metaLink: 'https://evil.example/s/a' }, /vr\.meta\.me/]] as const) expect((await err(queue(raw.videoId, o)))?.message, JSON.stringify(o)).toMatch(re);
    const id = await queue(raw.videoId, { metaLink: 'https://vr.meta.me/s/abc123' });
    expect((await err(queue(raw.videoId)))?.code).toBe('EXISTS');
    // ugyanaz a fájl másik néven sem mehet ki újra
    const twin = await approved({ title: 'Ugyanaz másik néven' });
    expect((await err(queue(twin.videoId)))?.message).toMatch(/Ugyanez a videófájl/);
    expect(await publishTick()).toMatchObject({ upload: 'kesz', linked: 1 });
    const p = await pub(id);
    expect(p).toMatchObject({ status: 'kesz', external_id: 'vid00000001', session_enc: '', error: '', note: '' });
    expect(yt.meta).toMatchObject({ snippet: { title: 'Breach the room' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } });
    expect(yt.meta!.snippet.description).toContain(`utm_content=${p.code}`);
    expect(yt.meta!.snippet.description).toContain('https://vr.meta.me/s/abc123');
    expect(Buffer.concat(yt.bytes).equals(video())).toBe(true);
    expect(await q1(`SELECT platform, external_id, game_id FROM content_posts WHERE id = $1`, [p.post_id])).toEqual({ platform: 'youtube', external_id: 'vid00000001', game_id: game });
    expect(await publishTick()).toMatchObject({ upload: 'nincs', linked: 0 });
    expect(yt.sessions).toBe(1);
    expect((await err(pubAction(id, { action: 'cancel' }, admin)))?.code).toBe('STATE');
    expect((await err(decideVideo(raw.videoId, DecideInput.parse({ decision: 'nem', note: 'mégse' }), admin, 'https://d')))?.code).toBe('BUSY');
    // törlés 90 nappal a kitétel után, előbb nem
    expect((await mediaTick(new Date(Date.now() + 89 * 86_400_000))).deleted).toBe(0);
    expect((await mediaTick(new Date(Date.now() + 91 * 86_400_000))).deleted).toBe(1);
    expect((await err(fileUrl(raw.id, false)))?.code).toBe('NOT_FOUND');
  });
  it('félbeszakadás: ugyanott folytatja, nem kezd új feltöltést; a nagy fájl darabonként megy', async () => {
    const big = video(CHUNK * 2 + 500), u = await approved({ data: big }), id = await queue(u.videoId);
    let puts = 0;
    yt.fail = (_u, i) => (i.method === 'PUT' && !String(new Headers(i.headers).get('content-range')).startsWith('bytes */') && ++puts === 2 ? 'network' : null);
    expect((await publishTick()).upload).toBe('var');
    expect(await pub(id)).toMatchObject({ status: 'feltoltes', sent_bytes: String(CHUNK), attempts: 1 });
    expect((await pub(id)).session_enc).not.toContain('googleapis');
    expect((await publishTick()).upload).toBe('nincs');      // előbb vár egy kicsit
    expect((await publishTick(new Date(Date.now() + 5 * 60_000))).upload).toBe('kesz');
    expect(yt.sessions).toBe(1); expect(yt.done).toBe(1);
    expect(Buffer.concat(yt.bytes).equals(big)).toBe(true);
  });
  it('az utolsó darab után elszállt válasz: megkérdezi, kész-e, és nem teszi ki kétszer; ha nem tudni, embert kér', async () => {
    const u = await approved(), id = await queue(u.videoId);
    let once = true;
    const orig = yt.fail = (_url: string, i: RequestInit) => { if (i.method === 'PUT' && once && !String(new Headers(i.headers).get('content-range')).startsWith('bytes */')) { once = false; yt.got = 3000; return 'network' as const; } return null; };
    void orig;
    expect((await publishTick()).upload).toBe('var');
    expect((await publishTick(new Date(Date.now() + 5 * 60_000))).upload).toBe('kesz');
    expect(yt.sessions).toBe(1); expect(yt.done).toBe(1); expect((await pub(id)).status).toBe('kesz');
    // másik videó: a feltöltés címe közben lejárt (404) → nem tudni
    const w = await approved({ data: video(3000, 9), title: 'Másik klip' }), wid = await queue(w.videoId, { title: 'Second clip' });
    let step = 0;
    yt.fail = (_url, i) => (i.method !== 'PUT' ? null : ++step === 1 ? 'network' : new Response('', { status: 404 }));
    await publishTick();
    expect((await publishTick(new Date(Date.now() + 5 * 60_000))).upload).toBe('bizonytalan');
    expect((await pub(wid)).status).toBe('ellenorizni');
    yt.fail = null;
    expect((await publishTick(new Date(Date.now() + 60 * 60_000))).upload).toBe('nincs');
    expect(yt.sessions).toBe(2);
    expect((await err(pubAction(wid, { action: 'retry', notThere: false }, admin)))?.code).toBe('CHECK');
    expect((await err(pubAction(wid, { action: 'posted', url: 'https://www.tiktok.com/@orbit/video/7300000000000000001' }, admin)))?.message).toMatch(/YouTube/);
    await pubAction(wid, { action: 'posted', url: 'https://www.youtube.com/watch?v=ZZZZZZZZZZZ' }, admin);
    expect(await pub(wid)).toMatchObject({ status: 'kesz', external_id: 'ZZZZZZZZZZZ' });
    expect((await pub(wid)).post_id).not.toBeNull();
  });
  it('a feltöltés lejárt az utolsó darab előtt → biztosan nincs kint, elölről kezdi', async () => {
    const u = await approved({ data: video(CHUNK * 2 + 9) }), id = await queue(u.videoId);
    let n = 0;
    yt.fail = (_url, i) => (i.method === 'PUT' && ++n === 2 ? new Response('', { status: 404 }) : null);
    expect((await publishTick()).upload).toBe('ujra');
    expect((await publishTick()).upload).toBe('kesz');
    expect(yt.sessions).toBe(2); expect(yt.done).toBe(1); expect((await pub(id)).status).toBe('kesz');
  });
  it('védelem kitétel előtt: kicserélt fájl, embargó, visszavont jog, vészleállítás, napi határ, lejárt kapcsolat, visszautasítás', async () => {
    const u = await approved(), id = await queue(u.videoId);
    await setStop('publish', true, team as never, 'próba');
    expect(await isStopped('publish')).toBe(true);
    expect((await publishTick()).upload).toBe('nincs');
    await setStop('publish', false, admin as never, '');
    await setDailyMax(0, admin);
    expect((await publishTick()).upload).toBe('var');
    expect((await pub(id)).error).toMatch(/napi határ 0/);
    await setDailyMax(3, admin);
    await q(`UPDATE video_publications SET scheduled_at = now() - interval '1 minute'`);
    yt.grant = false; resetYtCache();
    expect((await publishTick()).upload).toBe('var');
    expect(await pub(id)).toMatchObject({ status: 'varakozik', attempts: 0 });
    expect(await q1(`SELECT count(*)::int > 0 AS ok FROM notifications WHERE title LIKE '%újra kell kötni%'`)).toEqual({ ok: true });
    yt.grant = true; await setSecret('youtube', { refreshToken: 'r2', channelId: 'c', title: 'Orbit Channel', connectedAt: '' }, admin.id);
    await updateProfile(game, { embargoUntil: new Date(Date.now() + 86_400_000).toISOString() }, admin);
    expect((await publishTick()).upload).toBe('hiba');
    expect((await pub(id)).error).toMatch(/embargó/);
    await updateProfile(game, { embargoUntil: null }, admin);
    await pubAction(id, { action: 'retry', notThere: false }, admin);
    const key = [...files.keys()][0]; files.set(key, video(3000, 99));
    expect((await publishTick()).upload).toBe('hiba');
    expect((await pub(id)).error).toMatch(/nem ugyanaz/);
    files.set(key, video());
    await pubAction(id, { action: 'retry', notThere: false }, admin);
    yt.fail = (_url, i) => (i.method === 'POST' ? Response.json({ error: { errors: [{ reason: 'uploadLimitExceeded' }] } }, { status: 400 }) : null);
    expect((await publishTick()).upload).toBe('hiba');
    expect((await pub(id)).error).toMatch(/feltöltési határát/);
    yt.fail = null;
    await q(`UPDATE marketing_assets SET rights_ok = false WHERE video_id IS NOT NULL`);
    await pubAction(id, { action: 'retry', notThere: false }, admin);
    await publishTick();
    expect((await pub(id)).error).toMatch(/felhasználási joga/);
    expect(yt.sessions).toBe(0);
  });
  it('napi határ és időzítés; a privátként kitett vagy elutasított videóról szól', async () => {
    // rögzített napszak (holnap dél): este 10 után a „+2 óra” már másnapra esett, és a napi határ nem számított (2026-12-31)
    const T = new Date(); T.setUTCDate(T.getUTCDate() + 1); T.setUTCHours(11, 0, 0, 0); const at = (min: number) => new Date(T.getTime() + min * 60_000);
    await setDailyMax(1, admin);
    const a = await approved(), b = await approved({ data: video(3000, 2), title: 'Beta' }), ida = await queue(a.videoId, { at: at(-60).toISOString() });
    expect((await publishTick()).upload).toBe('nincs');
    yt.privacy = 'private';
    expect((await publishTick(at(0))).upload).toBe('kesz');
    expect((await pub(ida)).note).toMatch(/privátként/);
    const idb = await queue(b.videoId, { title: 'Second clip' });
    expect((await publishTick(at(1))).upload).toBe('var');
    expect((await pub(idb)).error).toMatch(/holnap/);
    expect(new Date((await pub(idb)).scheduled_at).getTime()).toBeGreaterThan(Date.now());
    yt.gone = true; await q(`UPDATE video_publications SET checked_at = NULL`);
    await publishTick(at(41));
    expect((await pub(ida)).note).toMatch(/nincs meg/);
    await pubAction(idb, { action: 'cancel' }, admin);
    expect((await pub(idb)).status).toBe('visszavonva');
    await queue(b.videoId, { title: 'Second clip' });      // visszavonás után újra lehet
  });
  it('más hely: az app csak előkészíti, ember teszi ki, és a linkjével rögzíti', async () => {
    const u = await approved({ channel: 'tiktok' }), id = await queue(u.videoId, { channel: 'tiktok', title: '' });
    expect(await publishTick(new Date(Date.now() + 60_000))).toMatchObject({ upload: 'nincs' });
    expect((await gamePublications(game, true)).find((p) => p.id === id)).toMatchObject({ source: 'kezi', status: 'varakozik' });
    await pubAction(id, { action: 'posted', url: 'https://www.tiktok.com/@orbit/video/7300000000000000001' }, admin);
    expect(await q1(`SELECT platform FROM content_posts WHERE id = $1`, [(await pub(id)).post_id])).toEqual({ platform: 'tiktok' });
    expect(yt.sessions).toBe(0);
  });

  // ------------------------------------------------------------------ heti terv és automatikus mód
  const NOW = new Date('2026-12-10T09:00:00+01:00'), WEEK = '2026-12-14', DUE = new Date('2026-12-15T18:01:00+01:00');
  const pack = async (assetOf: string) => {
    const asset = (await q1<{ id: string }>(`SELECT id FROM marketing_assets WHERE video_id = $1`, [assetOf]))!.id, id = await requestPackage(game, WEEK, '', team, NOW);
    const r = await ingestMarketing(MarketingIngest.parse({ packages: [{ id, goal: 'Kívánságlista', summary: 'Egy rövid videó a co-op játékról.', market: 'angol', learnings: 'Még nincs mért adat.', items: [{ channel: 'youtube', scheduledAt: '2026-12-15T18:00:00+01:00', title: 'Breach the room', body: 'Clear every corner with up to 4 friends.', cta: 'Wishlist it on Steam.', hashtags: ['VR'], assetId: asset, summary: 'Rövid harci klip.' }] }] }), NOW);
    expect(r.rejected).toEqual([]);
    const it = (await q1<{ id: string; version: number }>(`SELECT id, version FROM marketing_items WHERE package_id = $1`, [id]))!;
    await packageAction(id, { action: 'approve', versions: { [it.id]: it.version }, skipProblems: false }, admin, NOW);
    return it.id;
  };
  it('heti terv: csak bekapcsolva és így jóváhagyva megy ki magától, pontosan egyszer; a tétel „kitéve” lesz', async () => {
    const u = await approved();
    await pack(u.videoId);                      // alap: „Csak gombra”
    expect((await publishTick(DUE)).queued).toBe(0);
    await setVideoMode(game, ModeInput.parse({ mode: 'terv', hour: 18 }), admin);
    expect((await publishTick(DUE)).queued).toBe(0);   // a csomagot még a kézi mód tudatában hagyták jóvá
    expect((await marketingTick(DUE)).due).toBe(1);     // ezért marad a „Ki kell tenni”
  });
  it('heti terv bekapcsolva: idő előtt nem, időben igen', async () => {
    await setVideoMode(game, ModeInput.parse({ mode: 'terv', hour: 18 }), admin);
    const u = await approved(), item = await pack(u.videoId);
    expect((await gameMarketing(game, NOW))!.packages.flatMap((p) => p.items).find((i) => i.id === item)).toMatchObject({ auto: true, video: null, asset: { url: expect.stringMatching(/^\/api\/media\/[0-9a-f-]{36}$/) } });
    expect((await marketingTick(DUE)).due).toBe(0);
    expect((await publishTick(new Date('2026-12-15T17:59:00+01:00'))).queued).toBe(0);
    expect(await publishTick(DUE)).toMatchObject({ queued: 1, upload: 'kesz', linked: 1 });
    expect((await publishTick(DUE)).queued).toBe(0);
    expect(await q1(`SELECT status, post_id IS NOT NULL AS post FROM marketing_items WHERE id = $1`, [item])).toEqual({ status: 'kiteve', post: true });
    expect(yt.meta!.snippet.description).toMatch(/utm_campaign=week-[^&]+&utm_content=v[0-9a-f]{10}|utm_content=v[0-9a-f]{10}/);
    expect(yt.done).toBe(1);
  });
  it('automatikus mód: csak a bekapcsolás után jóváhagyott videó, a megadott órában, naponta egy', async () => {
    await approved({ title: 'Régi', data: video(3000, 1) });
    await setVideoMode(game, ModeInput.parse({ mode: 'auto', hour: 18 }), admin);
    expect((await err(setVideoMode(game, ModeInput.parse({ mode: 'auto', hour: 18 }), team)))?.code).toBe('FORBIDDEN');
    const day = new Date(); day.setHours(18, 5, 0, 0);
    expect((await publishTick(day)).queued).toBe(0);
    await approved({ title: 'Új 1', data: video(3000, 2) }); await approved({ title: 'Új 2', data: video(3000, 3) });
    const early = new Date(day); early.setHours(17, 59);
    expect((await publishTick(early)).queued).toBe(0);
    expect((await publishTick(day)).queued).toBe(1);
    expect((await publishTick(day)).queued).toBe(0);
    expect(await q1(`SELECT v.title, p.source, p.title AS t FROM video_publications p JOIN marketing_videos v ON v.id = p.video_id`)).toEqual({ title: 'Új 1', source: 'auto', t: 'Breach the room' });
    expect((await publishTick(new Date(day.getTime() + 86_400_000))).queued).toBe(1);
  });

  // ------------------------------------------------------------------ eredmény
  it('Steam- és Meta-táblázat: a poszt jele szerint, csak admin látja; rövidebb időszak nem írja felül a nagyobbat', async () => {
    const u = await approved(), id = await queue(u.videoId, { metaLink: 'https://vr.meta.me/s/abc123' });
    await publishTick();
    const code = (await pub(id)).code, csv = (v: number, w: number) => Buffer.from(`UTM Source,UTM Content,Total Visits,Wishlists,Purchases\nyoutube,${code},${v},${w},3\nyoutube,,5,1,0`);
    expect((await err(importLinks('steam', csv(100, 9), team)))?.code).toBe('FORBIDDEN');
    expect(await importLinks('steam', csv(100, 9), admin)).toEqual({ matched: 1, other: 1, lower: 0 });
    expect(await importLinks('steam', csv(40, 2), admin)).toMatchObject({ lower: 1 });
    expect(await importLinks('meta', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Link\tTotal clicks\tUnique clicks\tConversions\nhttps://vr.meta.me/s/ABC123/\t55\t50\t2', 'utf16le')]), admin)).toMatchObject({ matched: 1 });
    const [a] = await gamePublications(game, true), [t] = await gamePublications(game, false);
    expect(a.links).toEqual(expect.arrayContaining([expect.objectContaining({ source: 'steam', visits: 100, wishlists: 9, purchases: 3 }), expect.objectContaining({ source: 'meta', visits: 55, wishlists: null, purchases: 2 })]));
    expect(t.links).toEqual([]); expect(t.shifts).toEqual([]);
    expect((await err(importLinks('steam', Buffer.from('alma,korte\n1,2'), admin)))?.message).toMatch(/alma/);
  });
  it('kívánságlista-változás: 3 nap a megelőző 7-hez, csak elég adatnál, összeg nélkül', async () => {
    const u = await approved();
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, external_id, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/77/', 'steam:77', '77', 'kezi')`, [game]);
    const id = await queue(u.videoId); await publishTick();
    await q(`UPDATE video_publications SET finished_at = now() - interval '10 days' WHERE id = $1`, [id]);
    await q(`INSERT INTO steam_wl_apps (appid) VALUES (77)`);
    const fill = (from: number, to: number, n: number) => q(`INSERT INTO steam_wl_days (appid, date, adds) SELECT 77, ((now() - interval '10 days') AT TIME ZONE 'Europe/Budapest')::date + d, $3 FROM generate_series($1::int, $2::int) d`, [from, to, n]);
    await fill(-7, -1, 1);
    expect((await gamePublications(game, true))[0].shifts).toEqual([]);     // 7 db kevés
    await q(`UPDATE steam_wl_days SET adds = 10`); await fill(0, 2, 20);
    expect((await gamePublications(game, true))[0].shifts).toMatchObject([{ what: 'kivansaglista', pct: 100 }]);
  });
  it('„Miért ment ennyire?”: 7 nap után, legalább 5 mért videónál; kitalált szám és ok-okozat visszamegy; a tanulság a következő csomagba kerül', async () => {
    const ids: string[] = [];
    await setDailyMax(10, admin);
    for (let i = 0; i < 5; i++) { const u = await approved({ data: video(3000, i), title: `Klip ${i}` }); ids.push(await queue(u.videoId, { title: `Clip name ${'abcde'[i]}` })); await publishTick(); }
    await q(`UPDATE video_publications SET finished_at = now() - interval '8 days'`);
    await q(`UPDATE content_posts SET published_at = now() - interval '8 days'`);
    expect(await whyTick()).toBe(0);           // még nincs mért szám
    const posts = await q<{ post_id: string }>(`SELECT post_id FROM video_publications ORDER BY created_at`);
    for (const [i, p] of posts.entries()) await q(`INSERT INTO content_metrics (post_id, measured_at, measured_on, views, likes, comments, source) VALUES ($1, now() - interval '1 day', (now() - interval '1 day')::date, $2, 5, 1, 'kezi')`, [p.post_id, (i + 1) * 100]);
    expect(await whyTick()).toBe(5);
    expect(await whyTick()).toBe(0);
    const [w] = await whysForChat();
    expect(w.result).toMatchObject({ ourMedian: 300, measuredVideos: 5 });
    expect(JSON.stringify(w)).not.toMatch(/"visits"|"wishlists"|"purchases"/);
    const say = (o: object = {}) => ingestWhys([{ id: w.id, why: 'Valószínűleg a gyors kezdés miatt nézték tovább.', lesson: 'Kezdjetek rögtön akcióval.', sure: 'gyenge', ...o }]);
    expect((await say({ why: 'Ez 987 nézővel több volt.' })).rejected[0].reasons[0]).toMatch(/987/);
    expect((await say({ why: 'Ez okozta a sikert.' })).rejected[0].reasons[0]).toMatch(/valószínűleg/);
    expect(await say()).toEqual({ saved: 1, rejected: [] });
    expect(await lessonsOf(game)).toMatchObject([{ lesson: 'Kezdjetek rögtön akcióval.', sure: 'gyenge' }]);
    await requestPackage(game, WEEK, '', team, NOW);
    expect(JSON.stringify(await marketingForChat(NOW))).toContain('Kezdjetek rögtön akcióval.');
  });
  it('lejárt akció szövege már nem mehet ki', async () => {
    const u = await approved(), today = new Date(), d = (n: number) => new Date(today.getTime() + n * 86_400_000).toISOString().slice(0, 10);
    await addEvent(game, { kind: 'akcio', title: 'Winter sale 30% off', startsOn: d(-1), endsOn: d(1), publicOk: true, note: '' } as never, admin);
    const id = await queue(u.videoId, { body: 'Winter sale 30% off.', at: new Date(Date.now() + 3600_000).toISOString() });
    await q(`UPDATE marketing_events SET ends_on = $1, starts_on = $1`, [d(-1)]);
    expect((await publishTick(new Date(Date.now() + 2 * 3600_000))).upload).toBe('hiba');
    expect((await pub(id)).error).toMatch(/30/);
  });
});
