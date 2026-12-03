import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { setAIProviderForTests } from '@/lib/ai';
import { setYoutubeFetchForTests } from '@/lib/creators/youtube';
import { setTwitchFetchForTests, twitchLogin } from '@/lib/creators/twitch';
import { collectSources, type Candidates } from '@/lib/influencers/ai';
import { buildRows, requestSearch, resultsCsv, runNextInfluencerSearch, searchDetail } from '@/lib/influencers';
import { contactSeen, normKey, parseCount, profileFromHandle, scoreResults, urlFitsChannel, verifiedCount } from '@/lib/influencers/util';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('számok, források, linkek (tiszta függvények)', () => {
  it('követőszám értelmezése', () => {
    expect(parseCount('1.2M subscribers')).toBe(1_200_000);
    expect(parseCount('350K followers')).toBe(350_000);
    expect(parseCount('1,234,567 subscribers')).toBe(1_234_567);
    expect(parseCount('2,5 millió követő')).toBe(2_500_000);
    expect(parseCount('12.3k')).toBe(12_300);
    expect(parseCount('no number')).toBeNull();
  });
  it('szám csak szó szerinti idézettel a forrásból, egyező értékkel', () => {
    const texts = ['ThrillSeeker  (1.2M subscribers) covers Quest news'];
    expect(verifiedCount(1_200_000, '1.2M subscribers', texts)).toBe(1_200_000);
    expect(verifiedCount(1_500_000, '1.2M subscribers', texts)).toBeNull();        // eltérő érték → nem fogadjuk el
    expect(verifiedCount(null, '1.3M subscribers', texts)).toBeNull();             // nincs a forrásban
    expect(verifiedCount(null, '', texts)).toBeNull();
    expect(contactSeen('press@uploadvr.com', ['Send tips to press@uploadvr.com'])).toBe(true);
    expect(contactSeen('ceo@uploadvr.com', ['Send tips to press@uploadvr.com'])).toBe(false);
  });
  it('profil-link csak a csatorna domainjén; névből képzett link; kulcs; Twitch login', () => {
    expect(urlFitsChannel('tiktok', 'https://www.tiktok.com/@vrgamer')).toBe(true);
    expect(urlFitsChannel('tiktok', 'https://www.youtube.com/@vrgamer')).toBe(false);
    expect(urlFitsChannel('sajto', 'https://www.uploadvr.com')).toBe(true);
    expect(profileFromHandle('x', '@vr_news')).toBe('https://x.com/vr_news');
    expect(profileFromHandle('sajto', 'x')).toBeNull();
    expect(normKey('youtube', 'https://m.youtube.com/@Abc/', 'Abc')).toBe('youtube:youtube.com/@abc');
    expect(twitchLogin('https://www.twitch.tv/SomeStreamer')).toBe('somestreamer');
  });
  it('pontozás csatornán belül: nagy elérés + relevancia elöl; sajtónál nincs elérés-rész, alacsonyabb adatbiztonság', () => {
    const now = new Date('2026-12-03');
    const s = scoreResults([
      { key: 'a', channel: 'youtube', relevanceCount: 3, titleShare: null, followers: 1_000_000, avgViews: null, lastActivity: new Date('2026-11-30'), language: 'en' },
      { key: 'b', channel: 'youtube', relevanceCount: 1, titleShare: null, followers: 20_000, avgViews: null, lastActivity: new Date('2026-05-01'), language: 'en' },
      { key: 'c', channel: 'sajto', relevanceCount: 3, titleShare: null, followers: null, avgViews: null, lastActivity: new Date('2026-12-01'), language: '' },
    ], { language: 'en', now });
    expect(s[0].score).toBe(100);
    expect(s[1].score!).toBeLessThan(s[0].score!);
    expect(s[2].confidence).toBe('kozepes');
    expect(s[2].parts.find((p) => p.key === 'eleres')!.value).toBeNull();
  });
});

describe('forrás-ellenőrzés a jelölteken', () => {
  const blocks = [
    { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://list.example/top-vr-youtubers', title: 'Top VR YouTubers' }, { type: 'web_search_result', url: 'https://www.youtube.com/@QuestGuy', title: 'Quest Guy' }] },
    { type: 'text', text: 'Quest Guy has 850K subscribers.', citations: [{ type: 'web_search_result_location', url: 'https://list.example/top-vr-youtubers', title: 'Top VR YouTubers', cited_text: 'Quest Guy – 850K subscribers – business: biz@questguy.example' }] },
    { type: 'text', text: 'Other Guy has 2M subscribers.', citations: [{ type: 'web_search_result_location', url: 'https://list.example/top-vr-youtubers', title: 'Top VR YouTubers', cited_text: 'The list includes 2M subscribers channels.' }] },
  ];
  it('jegyzet [S#] jelölésekkel, a források szó szerinti idézeteivel', () => {
    const r = collectSources(blocks as never);
    expect(r.notes).toContain('[S1]');
    expect(r.sources[0]).toMatchObject({ id: 'S1', url: 'https://list.example/top-vr-youtubers' });
    expect(r.sources[0].texts).toHaveLength(2);
  });
  it('forrás nélkül kimarad; szám csak a névvel együtt idézve; kontakt csak forrásban; link csak a csatorna domainjén', () => {
    const { sources } = collectSources(blocks as never);
    const base = { handle: '', recent: [], lastActivity: '', lastActivitySourceId: '', language: 'en' };
    const cands: Candidates = [
      { ...base, name: 'Quest Guy', profileUrl: 'https://www.youtube.com/@QuestGuy', followers: 850_000, followersQuote: '850K subscribers', followersSourceId: 'S1', sourceIds: ['S1'],
        contacts: [{ kind: 'email', value: 'biz@questguy.example', sourceId: 'S1' }, { kind: 'email', value: 'private@questguy.example', sourceId: 'S1' }],
        recent: [{ title: 'Best Quest 3 shooters', date: '2026-11-20', sourceId: 'S1' }, { title: 'Made up', date: '2026-11-21', sourceId: 'S9' }] },
      { ...base, name: 'Other Guy', handle: 'otherguy', profileUrl: 'https://www.tiktok.com/@otherguy', followers: 2_000_000, followersQuote: '2M subscribers', followersSourceId: 'S1', sourceIds: ['S1'], contacts: [] },
      { ...base, name: 'Ghost', profileUrl: '', followers: 5, followersQuote: '5', followersSourceId: 'S7', sourceIds: ['S7'], contacts: [] },
      { ...base, name: 'Quest Guy', profileUrl: 'https://www.youtube.com/@QuestGuy', followers: null, followersQuote: '', followersSourceId: '', sourceIds: ['S2'], contacts: [] },
    ];
    const r = buildRows('youtube', cands, sources);
    expect(r.filtered).toBe(1);                                       // Ghost: nem létező forrás
    expect(r.rows).toHaveLength(2);                                   // a duplikált Quest Guy egyszer
    const qg = r.rows[0];
    expect(qg).toMatchObject({ followers: 850_000, followers_official: false, followers_source: 'https://list.example/top-vr-youtubers', url_checked: true, last_activity: '2026-11-20' });
    expect(qg.contacts).toEqual([{ kind: 'email', value: 'biz@questguy.example', source: 'https://list.example/top-vr-youtubers' }]);
    expect(qg.relevance).toHaveLength(1);
    const og = r.rows[1];
    expect(og.followers).toBeNull();                                  // a „2M subscribers” idézetben nincs benne a neve
    expect(og.url).toBe('https://www.youtube.com/@otherguy');         // TikTok-link YouTube-jelöltnél nem fogadható el → névből, nem ellenőrzött
    expect(og.url_checked).toBe(false);
  });
});

describe('teljes futás', () => {
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
  });
  afterEach(() => { setAnthropicFetchForTests(null); setYoutubeFetchForTests(null); setTwitchFetchForTests(null); delete process.env.YOUTUBE_API_KEY; process.env.AI_PROVIDER = 'demo'; delete process.env.ANTHROPIC_API_KEY; setAIProviderForTests(null); });
  afterAll(closePool);

  it('demó: azonnal kész, DEMÓ-jelölt mintaadat, csatornánként rangsor, CSV', async () => {
    const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
    const id = await requestSearch({ hardware: 'vr', channels: ['youtube', 'sajto'], language: 'en', perChannel: 30 }, uid);
    const d = (await searchDetail(id))!;
    expect(d.search).toMatchObject({ status: 'kesz', demo: true });
    expect(d.rows).toHaveLength(6);
    expect(d.rows.every((r) => r.name.startsWith('DEMÓ'))).toBe(true);
    const yt = (await searchDetail(id, { channel: 'youtube' }))!.rows;
    expect(yt.map((r) => r.followers)).toEqual([250000, 40000, 9000]);
    expect(resultsCsv(yt).split('\r\n')[0]).toContain('Rang;Új / ismert;Csatorna;Név');
    expect(yt.every((r) => !r.known)).toBe(true);
    // második keresés: alapból csak újak – az ismertek kimaradnak; „frissítéssel” megjelennek „már ismert” jelöléssel
    const id2 = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 30 }, uid);
    const d2 = (await searchDetail(id2))!;
    expect(d2.rows).toHaveLength(0);
    expect(d2.search.progress.known?.youtube).toBe(3);
    const id3 = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 30, refreshKnown: true }, uid);
    const d3 = (await searchDetail(id3))!;
    expect(d3.rows).toHaveLength(3);
    expect(d3.rows.every((r) => r.known && r.first_seen_at)).toBe(true);
    // más célhardvernél (PC) nem számít ismertnek
    const id4 = await requestSearch({ hardware: 'pc', channels: ['youtube'], language: 'en', perChannel: 30 }, uid);
    expect((await searchDetail(id4))!.rows).toHaveLength(3);
    await expect(requestSearch({ hardware: 'vr', channels: [], language: 'en', perChannel: 30 }, uid)).rejects.toThrow(/legalább egy/);
  });

  it('éles út (mock): webes kutatás → strukturálás → forrás-ellenőrzés → YouTube API-val hivatalos szám és nézettség; senkit nem keres meg', async () => {
    process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'test'; process.env.YOUTUBE_API_KEY = 'yt'; setAIProviderForTests(null);
    const uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
    let call = 0;
    setAnthropicFetchForTests((async (_u: string, init: RequestInit) => {
      call++;
      const body = JSON.parse(String(init.body));
      if (body.tools) return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200, server_tool_use: { web_search_requests: 3 } }, content: [
        { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://www.youtube.com/@QuestGuy', title: 'Quest Guy - YouTube' }] },
        { type: 'text', text: 'Quest Guy (850K subscribers) reviews Quest games.', citations: [{ type: 'web_search_result_location', url: 'https://www.youtube.com/@QuestGuy', title: 'Quest Guy - YouTube', cited_text: 'Quest Guy 850K subscribers' }] },
      ] }), { status: 200 });
      return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 500, output_tokens: 300 }, content: [{ type: 'text', text: JSON.stringify({ candidates: [
        { name: 'Quest Guy', profileUrl: 'https://www.youtube.com/@QuestGuy', handle: '@QuestGuy', followers: 850000, followersQuote: '850K subscribers', followersSourceId: 'S1',
          recent: [], lastActivity: '', lastActivitySourceId: '', contacts: [], language: 'en', sourceIds: ['S1'] }] }) }] }), { status: 200 });
    }) as typeof fetch);
    const pub = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();
    setYoutubeFetchForTests((async (url: string) => {
      if (url.includes('/channels')) return new Response(JSON.stringify({ items: [{ id: 'UCquestguy0000000000000', snippet: { title: 'Quest Guy', customUrl: '@questguy', description: 'Business: biz@questguy.example' }, statistics: { subscriberCount: '861000' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] }));
      if (url.includes('/playlistItems')) return new Response(JSON.stringify({ items: Array.from({ length: 6 }, (_, i) => ({ contentDetails: { videoId: `v${i}` } })) }));
      return new Response(JSON.stringify({ items: Array.from({ length: 6 }, (_, i) => ({ id: `v${i}`, snippet: { title: i < 3 ? `Quest 3 review ${i}` : `Cooking ${i}`, publishedAt: pub(10 + i) }, statistics: { viewCount: String(10000 * (i + 1)) }, contentDetails: { duration: 'PT12M' } })) }));
    }) as typeof fetch);
    const outBefore = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    const id = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 30 }, uid);
    expect((await searchDetail(id))!.search.status).toBe('sorban');            // élesben a háttérfolyamat futtatja
    await runNextInfluencerSearch();
    const d = (await searchDetail(id))!;
    expect(d.search).toMatchObject({ status: 'kesz', searches: 3, demo: false });
    expect(call).toBe(2);
    const r = d.rows[0];
    expect(r).toMatchObject({ name: 'Quest Guy', followers: 861000, followers_official: true, avg_views: 35000, median_views: 35000, sample_n: 6, url_checked: true });
    expect(r.contacts[0]).toMatchObject({ kind: 'email', value: 'biz@questguy.example' });
    expect(r.why).toMatch(/50%-a célhardveres/);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n).toBe(outBefore);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM ai_calls WHERE purpose = 'influencer_kereses'`))!.n).toBe(2);
  });
});
