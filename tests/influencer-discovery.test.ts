import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { setTwitchFetchForTests } from '@/lib/creators/twitch';
import { importFile, listDatabase } from '@/lib/influencers/database';
import { requestDiscovery, resetCrossrefPauseForTests, runCrossrefStep, runDiscoveryStep, ytQuota } from '@/lib/influencers/discovery';
import { cleanList, linksToProfile, pacificDay, profileHandle, ytChannelUrlsIn } from '@/lib/influencers/discovery-util';
import { runNextInfluencerSearch } from '@/lib/influencers';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('felderítés – tiszta függvények', () => {
  it('felhasználónév a profil-linkből; foglalt útvonal nem profil', () => {
    expect(profileHandle('tiktok', 'https://www.tiktok.com/@LSToast?lang=en')).toBe('lstoast');
    expect(profileHandle('tiktok', 'https://www.tiktok.com/tag/vr')).toBeNull();
    expect(profileHandle('instagram', 'https://www.instagram.com/vr.daily/')).toBe('vr.daily');
    expect(profileHandle('instagram', 'https://www.instagram.com/p/Cxyz/')).toBeNull();
    expect(profileHandle('x', 'https://twitter.com/UploadVR')).toBe('uploadvr');
    expect(profileHandle('x', 'https://x.com/search?q=vr')).toBeNull();
    expect(profileHandle('x', 'https://example.com/uploadvr')).toBeNull();
  });
  it('megerősítés csak a profil linkjével; azonos név, puszta @név, hosszabb név nem elég', () => {
    expect(linksToProfile('tiktok', 'lstoast', 'Business: x@y.com | TikTok: https://www.tiktok.com/@lstoast')).toBe('tiktok.com/@lstoast');
    expect(linksToProfile('tiktok', 'lstoast', 'Follow me on TikTok @lstoast')).toBeNull();
    expect(linksToProfile('tiktok', 'lstoast', 'tiktok.com/@lstoast2')).toBeNull();
    expect(linksToProfile('instagram', 'vr.daily', 'IG: instagram.com/vr.daily.')).toBe('instagram.com/vr.daily');
    expect(linksToProfile('instagram', 'vr.daily', 'instagram.com/vr.daily.extra')).toBeNull();
    expect(linksToProfile('x', 'uploadvr', 'twitter.com/UploadVR')).toBe('twitter.com/UploadVR');
    expect(linksToProfile('x', 'uploadvr', 'box.com/uploadvr')).toBeNull();   // nem x.com
  });
  it('YouTube-csatornalinkek szövegből (videólink nem), lista tisztítása, csendes-óceáni nap', () => {
    expect(ytChannelUrlsIn(['https://www.youtube.com/@Nerd.VR', 'https://youtube.com/watch?v=abc', 'youtube.com/channel/UC1234567890123456789012'])).toEqual(['https://www.youtube.com/@Nerd.VR', 'https://www.youtube.com/channel/UC1234567890123456789012']);
    expect(cleanList(' Beat Saber \n\nbeat saber\nHot Dogs, Horseshoes & Hand Grenades\n', 15)).toEqual(['Beat Saber', 'Hot Dogs, Horseshoes & Hand Grenades']);
    expect(pacificDay(new Date('2026-12-12T07:30:00Z'))).toBe('2026-12-11');   // PT = UTC−8 télen
    expect(pacificDay(new Date('2026-12-12T08:30:00Z'))).toBe('2026-12-12');
  });
});

// ---------------------------------------------------------------------------------------------
const NOW = new Date();
const ago = (d: number) => new Date(NOW.getTime() - d * 86400_000).toISOString();
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
type Calls = string[];
let uid = '';
const ENV = { ...process.env };

/** Hamis YouTube API: 3 csatorna; B videócíme nem célhardveres → nem lehet jelölt. */
function fakeYoutube(calls: Calls, o: { channels?: Record<string, { title: string; description: string; subs?: string; hidden?: boolean }>; handles?: Record<string, string> } = {}) {
  const ch = o.channels ?? {
    UCaaaaaaaaaaaaaaaaaaaaaa: { title: 'Quest Daily', description: 'VR every day. Business: biz@questdaily.example', subs: '120000' },
    UCbbbbbbbbbbbbbbbbbbbbbb: { title: 'Cooking Fun', description: '', subs: '900000' },
    UCcccccccccccccccccccccc: { title: 'PCVR Nerd', description: 'reviews', hidden: true },
  };
  setYoutubeFetchForTests(async (input) => {
    const u = new URL(String(input));
    calls.push(u.pathname.replace('/youtube/v3', '') + (u.searchParams.get('q') ? `?q=${u.searchParams.get('q')}` : ''));
    if (u.pathname.endsWith('/search')) {
      return json({ items: [
        { id: { videoId: 'v1' }, snippet: { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', channelTitle: 'Quest Daily', title: 'Best Meta Quest 3 games this month', publishedAt: ago(5) } },
        { id: { videoId: 'v2' }, snippet: { channelId: 'UCbbbbbbbbbbbbbbbbbbbbbb', channelTitle: 'Cooking Fun', title: 'Pasta in 10 minutes', publishedAt: ago(3) } },
        { id: { videoId: 'v3' }, snippet: { channelId: 'UCcccccccccccccccccccccc', channelTitle: 'PCVR Nerd', title: 'SteamVR &amp; PCVR review', publishedAt: ago(10) } },
        { id: { videoId: 'v4' }, snippet: { channelId: 'UCcccccccccccccccccccccc', channelTitle: 'PCVR Nerd', title: 'New VR shooter tested', publishedAt: ago(2) } },
      ] });
    }
    if (u.pathname.endsWith('/channels')) {
      const handle = u.searchParams.get('forHandle');
      const ids = handle ? [o.handles?.[handle.toLowerCase()]].filter(Boolean) as string[] : (u.searchParams.get('id') ?? '').split(',');
      return json({ items: ids.filter((id) => ch[id]).map((id) => ({ id, snippet: { title: ch[id].title, description: ch[id].description, customUrl: handle ?? undefined },
        statistics: ch[id].hidden ? { hiddenSubscriberCount: true } : { subscriberCount: ch[id].subs }, contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } } })) });
    }
    if (u.pathname.endsWith('/playlistItems')) {
      const pl = u.searchParams.get('playlistId')!;
      return json({ items: [1, 2, 3, 4, 5, 6].map((i) => ({ contentDetails: { videoId: `${pl}-${i}` } })) });
    }
    if (u.pathname.endsWith('/videos')) {
      const ids = (u.searchParams.get('id') ?? '').split(',');
      return json({ items: ids.map((id, i) => ({ id, snippet: { title: i % 2 ? 'Quest 3 mod test' : 'Daily vlog', publishedAt: ago(10 + i * 5) }, statistics: { viewCount: String(1000 * (i + 1)) }, contentDetails: { duration: 'PT12M' } })) });
    }
    return json({ error: 'nem várt' }, 404);
  });
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
  for (const k of ['YOUTUBE_API_KEY', 'TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET', 'YOUTUBE_DISCOVERY_DAILY_SEARCHES', 'YOUTUBE_DISCOVERY_DAILY_UNITS', 'YOUTUBE_XREF_DAILY_UNITS']) delete process.env[k];
  resetCrossrefPauseForTests();
});
afterEach(() => { setYoutubeFetchForTests(null); setTwitchFetchForTests(null); for (const k of Object.keys(process.env)) if (!(k in ENV)) delete process.env[k]; Object.assign(process.env, ENV); });
afterAll(closePool);
const runAll = async (max = 200) => { let i = 0; while (i < max && await runDiscoveryStep(NOW)) i++; return i; };

describe('mély felderítés – indítás', () => {
  it('kulcs nélkül nem indul; célhardver szerinti alap cél (VR 100 / PS VR2 50); egyszerre egy', async () => {
    await expect(requestDiscovery({ hardware: 'vr' }, uid)).rejects.toThrow(/YOUTUBE_API_KEY/);
    process.env.YOUTUBE_API_KEY = 'teszt';
    const id = await requestDiscovery({ hardware: 'psvr' }, uid);
    const s = await q1<{ per_channel: number; channels: string[]; kind: string; status: string; params: { queries: string[]; targets: { youtube: number } } }>(`SELECT per_channel, channels, kind, status, params FROM influencer_searches WHERE id = $1`, [id]);
    expect(s).toMatchObject({ per_channel: 50, channels: ['youtube'], kind: 'api', status: 'sorban' });
    expect(s!.params.queries[0]).toMatch(/PSVR2/);
    await expect(requestDiscovery({ hardware: 'vr' }, uid)).rejects.toThrow(/Már fut/);
    expect(await runNextInfluencerSearch()).toBeNull();   // a régi (AI-s) kereső nem nyúl a felderítéshez
  });
});

describe('mély felderítés – YouTube', () => {
  it('csak célhardveres videócímű csatorna; hivatalos számok; bizonyíték linkkel; e-mail a leírásból; rejtett feliratkozó = null; kvóta naplózva', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    const calls: Calls = [];
    fakeYoutube(calls);
    const id = await requestDiscovery({ hardware: 'vr', target: 5, queries: 'quest 3 games\nvr review' }, uid);
    await runAll();
    const s = await q1<{ status: string; progress: { counts: { youtube: number } }; quota_units: number }>(`SELECT status, progress, quota_units FROM influencer_searches WHERE id = $1`, [id]);
    expect(s!.status).toBe('kesz');
    expect(calls.filter((c) => c.startsWith('/search'))).toEqual(['/search?q=quest 3 games', '/search?q=vr review']);
    const rows = await q<{ name: string; url: string; followers: string | null; followers_official: boolean; relevance: { title: string; url: string }[]; contacts: { value: string }[]; sample_n: number; avg_views: number; known: boolean }>(
      `SELECT * FROM influencer_results WHERE search_id = $1 ORDER BY name`, [id]);
    expect(rows.map((r) => r.name)).toEqual(['PCVR Nerd', 'Quest Daily']);   // a főzős csatorna kimaradt
    const qd = rows.find((r) => r.name === 'Quest Daily')!;
    expect(qd).toMatchObject({ url: 'https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa', followers: '120000', followers_official: true, known: false });
    expect(qd.relevance[0]).toEqual({ title: 'Best Meta Quest 3 games this month', url: 'https://www.youtube.com/watch?v=v1', date: ago(5).slice(0, 10) });
    expect(qd.contacts).toEqual([expect.objectContaining({ kind: 'email', value: 'biz@questdaily.example' })]);
    expect(qd.sample_n).toBeGreaterThan(0);
    const nerd = rows.find((r) => r.name === 'PCVR Nerd')!;
    expect(nerd.followers).toBeNull();
    expect(nerd.followers_official).toBe(false);
    expect(nerd.relevance.map((x) => x.title)).toContain('SteamVR & PCVR review');   // HTML-entitás visszaalakítva
    const qz = await ytQuota(NOW);
    expect(qz.searches).toBe(2);
    expect(qz.units).toBe(1 + 2 * 2);   // 1 csatorna-lekérés + 2 × (feltöltéslista + videók)
    expect(s!.quota_units).toBe(5);
    const db = await listDatabase({ hardware: 'vr', channel: 'youtube' });
    expect(db.rows.map((r) => r.name).sort()).toEqual(['PCVR Nerd', 'Quest Daily']);
    expect(await q1(`SELECT 1 FROM influencer_candidates WHERE search_id = $1`, [id])).toBeNull();   // a köztes jelöltek törölve
  });

  it('elfogyott keresési keret: nem hív API-t, vár, és jelzi; keret után folytatja', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    process.env.YOUTUBE_DISCOVERY_DAILY_SEARCHES = '0';
    const calls: Calls = [];
    fakeYoutube(calls);
    const id = await requestDiscovery({ hardware: 'vr', target: 5, queries: 'quest' }, uid);
    expect(await runDiscoveryStep(NOW)).toBe(false);
    expect(calls).toEqual([]);
    const s = await q1<{ status: string; progress: { waiting: string } }>(`SELECT status, progress FROM influencer_searches WHERE id = $1`, [id]);
    expect(s).toMatchObject({ status: 'sorban', progress: { waiting: expect.stringMatching(/holnap/) } });
    process.env.YOUTUBE_DISCOVERY_DAILY_SEARCHES = '80';
    await runAll();
    expect((await q1<{ status: string }>(`SELECT status FROM influencer_searches WHERE id = $1`, [id]))!.status).toBe('kesz');
  });

  it('API-hiba egy kulcsszónál: a következőre lép, a hiba megjegyzésként látszik', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    const calls: Calls = [];
    fakeYoutube(calls);
    setYoutubeFetchForTests(async (input) => {
      const u = new URL(String(input));
      calls.push(u.pathname);
      if (u.pathname.endsWith('/search') && u.searchParams.get('q') === 'rossz') return json({ error: { message: 'bad request' } }, 400);
      if (u.pathname.endsWith('/search')) return json({ items: [{ id: { videoId: 'v9' }, snippet: { channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', channelTitle: 'Quest Daily', title: 'VR news', publishedAt: ago(1) } }] });
      if (u.pathname.endsWith('/channels')) return json({ items: [{ id: 'UCaaaaaaaaaaaaaaaaaaaaaa', snippet: { title: 'Quest Daily', description: '' }, statistics: { subscriberCount: '5' }, contentDetails: {} }] });
      return json({}, 404);
    });
    const id = await requestDiscovery({ hardware: 'vr', target: 5, queries: 'rossz\njó' }, uid);
    await runAll();
    const s = await q1<{ status: string; progress: { notes: string[] } }>(`SELECT status, progress FROM influencer_searches WHERE id = $1`, [id]);
    expect(s!.status).toBe('kesz');
    expect(s!.progress.notes.join(' ')).toMatch(/„rossz”: YouTube API hiba 400/);
    expect((await q<{ name: string; sample_n: number | null }>(`SELECT name, sample_n FROM influencer_results WHERE search_id = $1`, [id]))).toEqual([{ name: 'Quest Daily', sample_n: null }]);   // feltöltéslista nélkül: nem mért
  });
});

describe('mély felderítés – Twitch', () => {
  it('pontos nevű kategória → VOD-ok és élő adások csatornái, hivatalos követőszám; nem létező kategória jelölve; más nyelvű élő adás kimarad', async () => {
    process.env.TWITCH_CLIENT_ID = 'cid'; process.env.TWITCH_CLIENT_SECRET = 'sec';
    setTwitchFetchForTests(async (input) => {
      const u = new URL(String(input));
      if (u.hostname === 'id.twitch.tv') return json({ access_token: 'tok', expires_in: 3600 });
      const p = u.pathname.replace('/helix', '');
      if (p === '/games') return json({ data: u.searchParams.getAll('name').filter((n) => n === 'Beat Saber').map(() => ({ id: '111', name: 'Beat Saber' })) });
      if (p === '/videos' && u.searchParams.get('game_id')) return json({ data: [{ user_id: '1', user_login: 'saberpro', user_name: 'SaberPro', title: 'Expert+ run', url: 'https://www.twitch.tv/videos/9', created_at: ago(3), language: 'en' }] });
      if (p === '/streams') return json({ data: [
        { user_id: '2', user_login: 'livevr', user_name: 'LiveVR', title: 'Beat Saber live', started_at: ago(0), language: 'en' },
        { user_id: '3', user_login: 'devr', user_name: 'DeVR', title: 'Beat Saber deutsch', started_at: ago(0), language: 'de' },
      ] });
      if (p === '/users') { const l = u.searchParams.get('login')!; return json({ data: [{ id: l === 'saberpro' ? '1' : '2', login: l, display_name: l === 'saberpro' ? 'SaberPro' : 'LiveVR' }] }); }
      if (p === '/channels/followers') return json({ total: u.searchParams.get('broadcaster_id') === '1' ? 5000 : 800 });
      if (p === '/videos') return json({ data: [{ title: 'old vod', url: 'https://www.twitch.tv/videos/1', view_count: 300, created_at: ago(20) }] });
      return json({}, 404);
    });
    const id = await requestDiscovery({ hardware: 'vr', target: 5, twitchGames: 'Beat Saber\nNincs Ilyen Játék' }, uid);
    await runAll();
    const s = await q1<{ status: string; channels: string[]; progress: { tw: { missing: string[] } } }>(`SELECT status, channels, progress FROM influencer_searches WHERE id = $1`, [id]);
    expect(s).toMatchObject({ status: 'kesz', channels: ['twitch'] });
    expect(s!.progress.tw.missing).toEqual(['Nincs Ilyen Játék']);
    const rows = await q<{ name: string; url: string; followers: string; followers_official: boolean; avg_views: number; language: string }>(`SELECT * FROM influencer_results WHERE search_id = $1 ORDER BY name`, [id]);
    expect(rows.map((r) => [r.name, r.url, r.followers, r.followers_official, r.avg_views, r.language])).toEqual([
      ['LiveVR', 'https://www.twitch.tv/livevr', '800', true, 300, 'en'],
      ['SaberPro', 'https://www.twitch.tv/saberpro', '5000', true, 300, 'en'],
    ]);
  });
});

describe('YouTube-kereszthivatkozás (TikTok / Instagram / X)', () => {
  const TT = { lekeres: '2026-12-03', forrasok: { FS: { cim: 'Lista', url: 'https://example.com/lista' } }, sorok: [
    { nev: 'LSToast', handle: 'lstoast', rel: ['FS'] },
    { nev: 'Drumsy', handle: 'drumsy', rel: ['FS'] },
    { nev: 'Nobody', handle: 'nobodyvr', rel: ['FS'], kapcsolat_oldal: 'https://www.youtube.com/@drumsy' },   // a forrásban más csatorna linkje: nem számít
  ] };
  it('megerősített csak visszahivatkozással (számokkal); azonos név: nem megerősített, szám nélkül; nincs csatorna: „nincs”; 30 napig nem ellenőriz újra', async () => {
    process.env.YOUTUBE_API_KEY = 'teszt';
    await importFile({ hardware: 'vr', channel: 'tiktok', label: 't', data: TT as never }, uid);
    const calls: Calls = [];
    fakeYoutube(calls, {
      channels: { UCtoasttoasttoasttoast1: { title: 'LSToast YT', description: 'My TikTok: https://www.tiktok.com/@lstoast', subs: '250000' }, UCdrumsydrumsydrumsy12: { title: 'Drumsy YT', description: 'music', subs: '9999' } },
      handles: { '@lstoast': 'UCtoasttoasttoasttoast1', '@drumsy': 'UCdrumsydrumsydrumsy12' },
    });
    expect(await runCrossrefStep(NOW)).toBe(3);
    const db = await listDatabase({ channel: 'tiktok' });
    const by = (n: string) => db.rows.find((r) => r.name === n)!.yt_link!;
    expect(by('LSToast')).toMatchObject({ status: 'megerositett', url: 'https://www.youtube.com/channel/UCtoasttoasttoasttoast1', subscribers: 250000, evidence: expect.stringContaining('tiktok.com/@lstoast') });
    expect(by('LSToast').sampleN).toBeGreaterThan(0);
    expect(by('Drumsy')).toMatchObject({ status: 'nem_megerositett', url: 'https://www.youtube.com/channel/UCdrumsydrumsydrumsy12' });
    expect(by('Drumsy').subscribers).toBeUndefined();   // nem megerősítettnél nem vesszük át a számot
    expect(by('Nobody')).toMatchObject({ status: 'nincs' });
    expect((await ytQuota(NOW)).xrefUnits).toBe(4 + 2);   // 4 csatorna-lekérés (Nobodynál a forrásbeli link + a felhasználónév) + 2 a megerősített mérése   // 3 csatornakeresés + 2 a megerősített mérése
    expect(await runCrossrefStep(new Date(NOW.getTime() + 86400_000))).toBe(0);   // másnap még nem
    expect(await runCrossrefStep(new Date(NOW.getTime() + 31 * 86400_000))).toBe(3);
  });
  it('kulcs vagy keret nélkül nem fut', async () => {
    await importFile({ hardware: 'vr', channel: 'tiktok', label: 't', data: TT as never }, uid);
    expect(await runCrossrefStep(NOW)).toBe(0);
    process.env.YOUTUBE_API_KEY = 'teszt';
    process.env.YOUTUBE_XREF_DAILY_UNITS = '0';
    const calls: Calls = [];
    fakeYoutube(calls);
    expect(await runCrossrefStep(NOW)).toBe(0);
    expect(calls).toEqual([]);
  });
});
