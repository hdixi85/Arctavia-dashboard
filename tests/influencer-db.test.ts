import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q1 } from '@/lib/db';
import { addToCreators, findFeedUrl, importFile, latestFeedItem, listDatabase, refreshPending, requestRefresh, setFeedFetchForTests } from '@/lib/influencers/database';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('hírfolyam (tiszta függvények)', () => {
  it('feed-link a fejlécből, legfrissebb elem RSS-ből és Atomból', () => {
    expect(findFeedUrl('<head><link rel="alternate" type="application/rss+xml" href="/feed/"></head>', 'https://www.roadtovr.com/')).toBe('https://www.roadtovr.com/feed/');
    expect(findFeedUrl('<link rel="stylesheet" href="x.css">', 'https://a.example/')).toBeNull();
    expect(latestFeedItem('<rss><item><title>Old</title><pubDate>Mon, 01 Sep 2026 10:00:00 GMT</pubDate></item><item><title><![CDATA[New VR news]]></title><link>https://a/b</link><pubDate>Tue, 02 Dec 2026 09:00:00 GMT</pubDate></item></rss>'))
      .toEqual({ title: 'New VR news', date: '2026-12-02', url: 'https://a/b' });
    expect(latestFeedItem('<feed><entry><title>Ep 12</title><updated>2026-11-30T08:00:00Z</updated><link href="https://p/12"/></entry></feed>')).toEqual({ title: 'Ep 12', date: '2026-11-30', url: 'https://p/12' });
    expect(latestFeedItem('<html>nincs</html>')).toBeNull();
  });
});

let uid = '';
const TT = { lekeres: '2026-12-03', forrasok: { FS: { cim: 'Feedspot – VR TikTok (frissítve 2026-08-19)', url: 'https://creators.feedspot.com/virtual_reality_tiktok_influencers/' } }, sorok: [
  { nev: 'LSToast', handle: 'lstoast', kovetok: 6400000, szoveg: '6.4M', forras: 'tiktok', nyelv: 'en', temak: 'Beat Saber, Ghosts of Tabor', email: 'LSToast@ValVR.com', email_forras: 'tiktok', rel: ['FS', 'tiktok'], loves: true },
  { nev: 'Drumsy', handle: 'drumsyofficial', kovetok: 3500000, szoveg: '3.5M', forras: 'tiktok', nyelv: 'en', temak: 'VRChat', maszk: '*****@gmail.com (FS)', rel: ['FS', 'tiktok'] },
  { nev: 'Forrás nélkül', handle: 'nosrc', kovetok: 5, szoveg: '5', forras: 'X9', rel: ['X9'] },
] };
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id;
});
afterEach(() => setFeedFetchForTests(null));
afterAll(closePool);

describe('influencer-adatbázis', () => {
  it('betöltés: csak forrással igazolt sor; link a felhasználónévből („nem ellenőrzött”); e-mail forrással, maszkolt részlegesként', async () => {
    const r = await importFile({ hardware: 'vr', channel: 'tiktok', label: 'tiktok_vr', data: TT as never }, uid);
    expect(r).toMatchObject({ rows: 2, skipped: 1 });
    const d = await listDatabase();
    expect(d.rows.map((x) => x.name)).toEqual(['LSToast', 'Drumsy']);
    const ls = d.rows[0];
    expect(ls).toMatchObject({ url: 'https://www.tiktok.com/@lstoast', url_checked: false, followers: 6400000, followers_quote: '6.4M', followers_source: 'https://www.tiktok.com/@lstoast', tags: ['loves'], hardware: ['vr'] });
    expect(ls.contacts).toEqual([{ kind: 'email', value: 'LSToast@ValVR.com', source: 'https://www.tiktok.com/@lstoast' }]);
    expect(d.rows[1].contacts[0]).toMatchObject({ kind: 'reszleges', value: '*****@gmail.com (FS)' });
  });

  it('több piac: ugyanaz a profil egyszer, VR + PS VR2 címkével, „már ismert”; szűrés piacra, csatornára, szövegre', async () => {
    await importFile({ hardware: 'vr', channel: 'tiktok', label: 'a', data: TT as never }, uid);
    await importFile({ hardware: 'psvr', channel: 'tiktok', label: 'b', data: { ...TT, sorok: [{ ...TT.sorok[0], kovetok: 6500000, szoveg: '6.5M', email: '', email_forras: '' }] } as never }, uid);
    const d = await listDatabase();
    expect(d.rows).toHaveLength(2);
    const ls = d.rows.find((x) => x.name === 'LSToast')!;
    expect([...ls.hardware].sort()).toEqual(['psvr', 'vr']);
    expect(ls).toMatchObject({ followers: 6500000, known: true });
    expect((await listDatabase({ hardware: 'psvr' })).rows.map((x) => x.name)).toEqual(['LSToast']);
    expect((await listDatabase({ q: 'vrchat' })).rows.map((x) => x.name)).toEqual(['Drumsy']);
    expect((await listDatabase({ channel: 'youtube' })).rows).toHaveLength(0);
    // a PS VR2-es sorban nincs e-mail, de a profil korábbi (VR-es) sorából látszik és felvételkor is átjön
    expect(ls.contacts[0]).toMatchObject({ kind: 'email', value: 'LSToast@ValVR.com' });
    const a = await addToCreators(ls.id, uid);
    expect((await q1<{ business_email: string }>(`SELECT business_email FROM creators WHERE id = $1`, [a.creatorId]))!.business_email).toBe('lstoast@valvr.com');
  });

  it('ingyenes frissítés: sajtó hírfolyamból; TikTok és kulcs nélküli YouTube megjegyzéssel; felvétel a Creator-listába egyszer', async () => {
    await importFile({ hardware: 'vr', channel: 'tiktok', label: 'a', data: TT as never }, uid);
    await importFile({ hardware: 'vr', channel: 'sajto', label: 's', data: { forrasok: { R: { cim: 'Road to VR – kapcsolat', url: 'https://www.roadtovr.com/contact-send-a-tip/' } },
      sorok: [{ nev: 'Road to VR', tipus: 'VR-hírportál', url: 'https://www.roadtovr.com/', email: 'tips@roadtovr.com', email_forras: 'R', rel: ['R'], nyelv: 'en' }] } as never }, uid);
    await importFile({ hardware: 'pc', channel: 'youtube', label: 'y', data: { forrasok: { V: { cim: 'vidIQ', url: 'https://vidiq.com/x' } },
      sorok: [{ nev: 'Some PC', handle: '@somepc', kovetok: 100000, szoveg: '100K', forras: 'V', rel: ['V'], nyelv: 'en' }] } as never }, uid);
    setFeedFetchForTests((async (url: string) => new Response(url.includes('/feed')
      ? '<rss><item><title>Iron Man VR update</title><pubDate>Tue, 02 Dec 2026 09:00:00 GMT</pubDate></item></rss>'
      : '<html><head><link rel="alternate" type="application/rss+xml" href="https://www.roadtovr.com/feed/"></head></html>')) as typeof fetch);
    expect(await requestRefresh(uid)).toBe(4);
    expect((await listDatabase()).refresh!.pending).toBe(4);
    expect(await refreshPending(10)).toBe(4);
    const d = await listDatabase();
    expect(d.refresh!.pending).toBe(0);
    const rv = d.rows.find((x) => x.name === 'Road to VR')!;
    expect(rv).toMatchObject({ feed_url: 'https://www.roadtovr.com/feed/', refresh_note: 'hírfolyam: legutóbbi „Iron Man VR update”' });
    expect(String(rv.last_activity)).toMatch(/2026-12-0[12]|Dec 0[12] 2026/);
    expect(d.rows.find((x) => x.name === 'LSToast')!.refresh_note).toMatch(/ingyenesen nem frissíthető/);
    expect(d.rows.find((x) => x.name === 'Some PC')!.refresh_note).toMatch(/kulcs nélkül/);
    const ls = d.rows.find((x) => x.name === 'LSToast')!;
    const a = await addToCreators(ls.id, uid);
    expect(a.existed).toBe(false);
    expect(await q1(`SELECT business_email, email_source FROM creators WHERE id = $1`, [a.creatorId])).toEqual({ business_email: 'lstoast@valvr.com', email_source: 'https://www.tiktok.com/@lstoast' });
    expect((await addToCreators(ls.id, uid)).existed).toBe(true);
    expect((await listDatabase()).rows.find((x) => x.name === 'LSToast')!.creator_id).toBe(a.creatorId);
  });
});
