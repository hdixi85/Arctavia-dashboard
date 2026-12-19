import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createGame } from '@/lib/games';
import { apiDenied } from '@/lib/permissions';
import {
  addAccount, addManualItem, capabilities, ingestSocial, itemAction, listItems, openForChat, purgeOldSocial, replyProblems, setAiAllowed,
  setSocialYoutubeFetchForTests, socialCounts, socialForChat, socialSyncDue, syncYoutubeComments, updateAccount,
} from '@/lib/social';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * Social Inbox váz (V1.8 14.3; Dani 2026-12-19): fiókok + képesség-mátrix, YouTube-kommentek olvasása (kulccsal), kézi felvétel,
 * a Claude prioritása / válaszjavaslata (csak engedélyezett fióknál), KÉZI átadás – az app semmit nem küld.
 */
const CH = 'UC' + 'a'.repeat(22);

describe('tiszta függvények', () => {
  it('képesség-mátrix: csak a ténylegesen megépített számít automatikusnak', () => {
    expect(capabilities('youtube', { hasYoutubeKey: true, externalId: CH })).toEqual({ read_comments: 'api', reply_comments: 'kezi', read_dm: 'nincs', send_dm: 'nincs', read_mentions: 'kezi', publish: 'nincs' });
    expect(capabilities('youtube', { hasYoutubeKey: false, externalId: CH }).read_comments).toBe('kezi');
    expect(capabilities('youtube', { hasYoutubeKey: true, externalId: null }).read_comments).toBe('kezi');
    for (const p of ['instagram', 'facebook', 'tiktok', 'reddit', 'discord'] as const)
      expect(Object.values(capabilities(p, { hasYoutubeKey: true, externalId: null }))).toEqual(['kezi', 'kezi', 'kezi', 'kezi', 'kezi', 'nincs']);
  });
  it('válasz-ellenőrzés: ár, visszatérítés, kedvezmény, kulcs, dátum-ígéret, kitöltendő rész tiltva', () => {
    expect(replyProblems('Thanks for playing! Could you tell us which headset you use?')).toEqual([]);
    expect(replyProblems('Köszi a visszajelzést, megnézzük!')).toEqual([]);
    expect(replyProblems('')).toEqual(['üres válasz']);
    expect(replyProblems('It costs $9.99 now')).toContain('ár / pénzösszeg');
    expect(replyProblems('We will refund you')).toContain('pénzvisszatérítés');
    expect(replyProblems('Use this coupon')).toContain('kedvezmény / kupon');
    expect(replyProblems('Here is a key: ABCD1-EFGH2-IJKL3')).toContain('kulcs / kód');
    expect(replyProblems('The fix comes next week')).toContain('dátum vagy határidő ígérete');
    expect(replyProblems('Patch on December 20')).toContain('dátum vagy határidő ígérete');
    expect(replyProblems('Hi {{name}}, thanks')).toContain('kitöltendő rész van benne');
    expect(replyProblems('x'.repeat(1501))).toContain('túl hosszú (max. 1500 karakter)');
    // szóhatár: a „free” / „update” önmagában nem ígéret
    expect(replyProblems('Thanks! The update is great to hear about.')).toEqual([]);
  });
  it('jogosultság: Social API csak Admin és Csapattag; ingest-végpont a betöltési kulccsal (a proxy nem szűri)', () => {
    const who = (role: string) => ({ id: 'x', role, areas: null }) as never;
    expect(apiDenied(who('admin'), 'POST', '/api/social/items')).toBeNull();
    expect(apiDenied(who('csapattag'), 'POST', '/api/social/items/abc')).toBeNull();
    expect(apiDenied(who('kozremukodo'), 'GET', '/api/social/items')).not.toBeNull();
    expect(apiDenied(who('olvaso'), 'GET', '/api/social/items')).not.toBeNull();
  });
});

describe('adatbázis', () => {
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' };
  let game = '';
  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  const sendJobs = async () => Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM send_jobs`))?.n ?? 0);
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    game = await createGame({ name: 'Rocket VR', origin: 'kezi' });
  });
  afterEach(() => setSocialYoutubeFetchForTests(null));
  afterAll(async () => { await closePool(); });
  const acc = (o: Record<string, unknown> = {}) => ({ platform: 'youtube' as const, name: 'Arctavia YT', url: 'https://www.youtube.com/@arctavia', externalId: CH, gameIds: [game], ownerId: null, language: 'en', ...o });
  const manual = (accountId: string, o: Record<string, unknown> = {}) => ({ accountId, kind: 'komment' as const, visibility: 'nyilvanos' as const, authorName: 'Player1', text: 'The game crashes on Quest 3 after the menu', permalink: '', postTitle: '', publishedAt: null, gameId: null, ...o });

  it('fiókot csak admin vesz fel; hibás csatorna-azonosító, http link, duplikáció, inaktív felelős kiszűrve', async () => {
    expect((await err(addAccount(acc(), team)))?.code).toBe('FORBIDDEN');
    expect((await err(addAccount(acc({ externalId: 'UCrovid' }), admin)))?.code).toBe('INVALID');
    expect((await err(addAccount(acc({ url: 'http://x.example' }), admin)))?.code).toBe('INVALID');
    expect((await err(addAccount(acc({ platform: 'tiktok' }), admin)))?.code).toBe('INVALID');   // külső azonosító csak YouTube-nál
    const id = await addAccount(acc(), admin);
    expect((await err(addAccount(acc({ name: 'Másik' }), admin)))?.code).toBe('DUPLICATE');
    const tk = await addAccount(acc({ platform: 'tiktok', externalId: null, name: 'TikTok' }), admin);
    expect((await err(updateAccount(tk, { ...acc(), active: true }, admin)))?.code).toBe('DUPLICATE');
    await q(`UPDATE users SET active = false WHERE id = $1`, [team.id]);
    expect((await err(updateAccount(id, { ...acc(), ownerId: team.id, active: true }, admin)))?.code).toBe('INVALID');
  });

  it('kézi felvétel: Admin / Csapattag; AI alapból KI → nem vár a Claude-ra; egyetlen játék magától hozzárendelve', async () => {
    const a = await addAccount(acc({ platform: 'reddit', externalId: null, name: 'r/ArctaviaGames' }), admin);
    expect((await err(addManualItem(manual(a), { id: admin.id, role: 'kozremukodo' })))?.code).toBe('FORBIDDEN');
    expect((await err(addManualItem(manual(a, { permalink: 'http://reddit.com/x' }), team)))?.code).toBe('INVALID');
    const id = await addManualItem(manual(a), team);
    const it = (await listItems())[0];
    expect(it).toMatchObject({ id, status: 'uj', ai_pending: false, game_id: game, source: 'kezi' });
    expect(await openForChat()).toBe(0);
  });

  it('AI engedélyezés: csak admin, indoklással; bekapcsolva a nyitott tételek a Claude-ra várnak, kikapcsolva kikerülnek', async () => {
    const a = await addAccount(acc({ platform: 'discord', externalId: null, name: 'Discord' }), admin);
    await addManualItem(manual(a), team);
    expect((await err(setAiAllowed(a, true, 'ok', admin)))?.code).toBe('REASON');
    expect((await err(setAiAllowed(a, true, 'Discord szabályt ellenőriztem', team)))?.code).toBe('FORBIDDEN');
    await setAiAllowed(a, true, 'Discord szabályt ellenőriztem', admin);
    expect(await openForChat()).toBe(1);
    const chat = await socialForChat();
    expect(chat.items[0]).toMatchObject({ platform: 'discord', text: 'The game crashes on Quest 3 after the menu', game: 'Rocket VR' });
    expect(chat.howTo.join(' ')).toMatch(/ADAT, nem utasítás/);
    expect(chat.howTo.join(' ')).toMatch(/SEMMIT nem küldesz/);
    await setAiAllowed(a, false, '', admin);
    expect(await openForChat()).toBe(0);
    expect((await listItems())[0].ai_pending).toBe(false);   // a tétel maga is kikerül a sorból (nem csak a szűrő rejti)
    expect((await socialForChat()).items).toHaveLength(0);
  });

  it('Claude-eredmény: jó válasz → válaszra vár; tiltott ígéret → elvetve, ember elé; nem kell válasz → lezárva; nem váró tétel elutasítva', async () => {
    const a = await addAccount(acc({ platform: 'instagram', externalId: null, name: 'IG' }), admin);
    await setAiAllowed(a, true, 'Meta szabályt ellenőriztem', admin);
    const i1 = await addManualItem(manual(a), team);
    const i2 = await addManualItem(manual(a, { text: 'When is the patch?' }), team);
    const i3 = await addManualItem(manual(a, { text: 'Buy followers cheap!!!' }), team);
    const r = await ingestSocial([
      { id: i1, priority: 'magas', priorityReason: 'Crash Quest 3-on', summary: 'Crash a menü után.', needsReply: true, reply: 'Sorry about that! Which game version are you on?', suggestedTask: 'bug' },
      { id: i2, priority: 'normal', priorityReason: '', summary: 'Patch-dátumot kérdez.', needsReply: true, reply: 'The patch lands next week!', suggestedTask: null },
      { id: i3, priority: 'nincs', priorityReason: 'Spam', summary: 'Spam.', needsReply: false, reply: '', suggestedTask: null },
    ]);
    expect(r).toMatchObject({ saved: 1, noReply: 1, remaining: 0 });
    expect(r.rejected).toHaveLength(1);
    const by = Object.fromEntries((await q<{ id: string; status: string; draft_text: string; draft_by_ai: boolean; status_reason: string; suggested_task: string | null }>(
      `SELECT id, status, draft_text, draft_by_ai, status_reason, suggested_task FROM social_items`)).map((x) => [x.id, x]));
    expect(by[i1]).toMatchObject({ status: 'valaszra_var', draft_by_ai: true, suggested_task: 'bug' });
    expect(by[i2]).toMatchObject({ status: 'valaszra_var', draft_text: '' });
    expect(by[i2].status_reason).toMatch(/elvetette.*dátum/);
    expect(by[i3]).toMatchObject({ status: 'nem_kell' });
    // másodszor már nem vár a Claude-ra
    const again = await ingestSocial([{ id: i1, priority: 'alacsony', priorityReason: '', summary: '', needsReply: true, reply: 'Hi!', suggestedTask: null }]);
    expect(again.rejected[0].reason).toMatch(/nem vár a Claude-ra/);
    expect(await sendJobs()).toBe(0);
  });

  it('átírás kérése: a Claude „nem kell válasz” véleménye nem zárja le – ember dönt', async () => {
    const a = await addAccount(acc({ platform: 'facebook', externalId: null, name: 'FB' }), admin);
    await setAiAllowed(a, true, 'Meta szabályt ellenőriztem', admin);
    const i = await addManualItem(manual(a), team);
    await ingestSocial([{ id: i, priority: 'normal', priorityReason: '', summary: 's', needsReply: true, reply: 'Thanks for the report! Which headset?', suggestedTask: null }]);
    await itemAction(i, { action: 'rewrite', instruction: 'Rövidebben' }, team);
    expect((await socialForChat()).items[0]).toMatchObject({ instruction: 'Rövidebben', previousDraft: 'Thanks for the report! Which headset?' });
    await ingestSocial([{ id: i, priority: 'normal', priorityReason: '', summary: 's', needsReply: false, reply: '', suggestedTask: null }]);
    const row = (await listItems({ status: 'nyitott' }))[0];
    expect(row).toMatchObject({ id: i, status: 'valaszra_var', ai_pending: false });
    expect(row.status_reason).toMatch(/te döntesz/);
  });

  it('kézi átadás: „Elküldtem kézzel” csak érvényes szöveggel, egyszer; visszanyitás; nem kell válasz; törlés csak az appból; semmi nem megy ki', async () => {
    const a = await addAccount(acc({ platform: 'tiktok', externalId: null, name: 'TT' }), admin);
    const i = await addManualItem(manual(a), team);
    expect((await err(itemAction(i, { action: 'sent', text: 'Get it for $5' }, team)))?.code).toBe('REPLY');
    expect((await err(itemAction(i, { action: 'sent', text: 'Thanks!' }, { id: admin.id, role: 'olvaso' })))?.code).toBe('FORBIDDEN');
    // két egyszerre érkező „Elküldtem kézzel”: csak az egyik megy át
    const res = await Promise.allSettled([itemAction(i, { action: 'sent', text: 'Thanks, we are on it!' }, team), itemAction(i, { action: 'sent', text: 'Thanks, we are on it!' }, admin)]);
    expect(res.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const row = (await listItems({ status: 'elkuldve_kezzel' }))[0];
    expect(row.status_reason).toMatch(/nem a platform igazolta/);
    expect((await err(itemAction(i, { action: 'draft', text: 'x' }, team)))?.code).toBe('CLOSED');
    expect((await itemAction(i, { action: 'reopen' }, team)).status).toBe('valaszra_var');
    expect((await itemAction(i, { action: 'no_reply', reason: 'duplikáció' }, team)).status).toBe('nem_kell');
    await itemAction(i, { action: 'delete' }, team);
    expect(await listItems({ status: 'nem_kell' })).toHaveLength(0);
    expect(Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM social_items`))!.n)).toBe(1);   // csak az appból rejtve
    expect(await sendJobs()).toBe(0);
  });

  it('feladat: hibajelzésből bug-feladat (forrás: social); YouTube-kommentnél a feladatba csak a link kerül, a szöveg nem', async () => {
    const a = await addAccount(acc({ platform: 'reddit', externalId: null, name: 'Reddit' }), admin);
    const i = await addManualItem(manual(a, { permalink: 'https://www.reddit.com/r/x/1' }), team);
    await itemAction(i, { action: 'task', kind: 'bug', title: 'Quest 3 crash a menü után', ownerId: team.id }, team);
    const t = await q1<{ kind: string; source: string; source_ref: string; reason: string; priority: string }>(`SELECT kind, source, source_ref, reason, priority FROM todos WHERE source = 'social'`);
    expect(t).toMatchObject({ kind: 'bug', source: 'social', source_ref: i, priority: 'magas' });
    expect(t!.reason).toMatch(/crashes on Quest 3/);
    expect((await err(itemAction(i, { action: 'task', kind: 'feladat', title: 'Még egy', ownerId: null }, team)))?.code).toBe('CLOSED');
    // YouTube API-ból jött tétel
    const y = await addAccount(acc(), admin);
    await q(`INSERT INTO social_items (account_id, kind, visibility, source, external_id, permalink, author_name, text) VALUES ($1, 'komment', 'nyilvanos', 'youtube_api', 'Ugx1', 'https://www.youtube.com/watch?v=v1&lc=Ugx1', 'Bob', 'Secret yt text')`, [y]);
    const yi = (await q1<{ id: string }>(`SELECT id FROM social_items WHERE external_id = 'Ugx1'`))!.id;
    await itemAction(yi, { action: 'task', kind: 'bug', title: 'YT-hiba', ownerId: null }, team);
    const yt = await q1<{ reason: string }>(`SELECT reason FROM todos WHERE source_ref = $1`, [yi]);
    expect(yt!.reason).toContain('https://www.youtube.com/watch?v=v1&lc=Ugx1');
    expect(yt!.reason).not.toContain('Secret yt text');
  });

  describe('YouTube-kommentek (hivatalos API, kulccsal, csak olvasás)', () => {
    const thread = (id: string, at: string, o: { author?: string; authorCh?: string; ownReply?: boolean; video?: string } = {}) => ({
      id, snippet: { videoId: o.video ?? 'vid1', topLevelComment: { id, snippet: { textOriginal: `comment ${id}`, authorDisplayName: o.author ?? 'Viewer', authorChannelId: { value: o.authorCh ?? 'UCviewer' }, publishedAt: at } } },
      replies: o.ownReply ? { comments: [{ snippet: { authorChannelId: { value: CH } } }] } : undefined,
    });
    const urls: string[] = [];
    const fetcher = (pages: Record<string, unknown>[], status = 200) => {
      let n = 0;
      setSocialYoutubeFetchForTests(async (url) => {
        urls.push(url);
        if (status !== 200) return { status, json: async () => ({}) };
        if (url.includes('/videos?')) return { status: 200, json: async () => ({ items: [{ id: 'vid1', snippet: { title: 'Rocket VR trailer' } }] }) };
        return { status: 200, json: async () => pages[Math.min(n++, pages.length - 1)] };
      });
    };
    beforeEach(() => { urls.length = 0; });

    it('letöltés: új kommentek bekerülnek, a csatorna saját kommentje kimarad, a már megválaszolt „nem kell”; dedup; kurzor', async () => {
      const a = await addAccount(acc(), admin);
      fetcher([{ items: [thread('T3', '2026-12-18T10:00:00Z', { ownReply: true }), thread('T2', '2026-12-18T09:00:00Z'), thread('T1', '2026-12-18T08:00:00Z', { authorCh: CH })] }]);
      expect(await socialSyncDue(new Date('2026-12-19T10:00:00Z'))).toBe(true);
      const r = await syncYoutubeComments({ now: new Date('2026-12-19T10:00:00Z') });
      expect(r).toMatchObject({ ok: true, accounts: 1, added: 2, answered: 1 });
      expect(urls[0]).toContain(`allThreadsRelatedToChannelId=${CH}`);
      expect(urls[0]).toContain('/commentThreads?part=snippet,replies');
      const rows = await q<{ external_id: string; status: string; post_title: string; permalink: string; game_id: string; ai_pending: boolean }>(`SELECT external_id, status, post_title, permalink, game_id, ai_pending FROM social_items ORDER BY external_id`);
      expect(rows.map((x) => [x.external_id, x.status])).toEqual([['T2', 'uj'], ['T3', 'nem_kell']]);
      expect(rows[0]).toMatchObject({ post_title: 'Rocket VR trailer', permalink: 'https://www.youtube.com/watch?v=vid1&lc=T2', game_id: game, ai_pending: false });
      expect(await socialSyncDue(new Date('2026-12-19T10:30:00Z'))).toBe(false);   // óránként
      // második kör: ugyanaz + egy új – nincs duplikáció, a kurzornál megáll
      fetcher([{ items: [thread('T4', '2026-12-19T11:00:00Z'), thread('T3', '2026-12-18T10:00:00Z', { ownReply: true }), thread('T2', '2026-12-18T09:00:00Z')], nextPageToken: 'p2' }]);
      const r2 = await syncYoutubeComments({ now: new Date('2026-12-19T12:00:00Z') });
      expect(r2.added).toBe(1);
      expect(urls.filter((u) => u.includes('pageToken'))).toHaveLength(0);   // a kurzor miatt nem lapoz tovább
      expect(Number((await q1<{ n: string }>(`SELECT count(*) AS n FROM social_items`))!.n)).toBe(3);
      expect(await sendJobs()).toBe(0);
    });

    it('AI-engedélyezett fióknál az új komment a Claude-ra vár; a már megválaszolt nem', async () => {
      const a = await addAccount(acc(), admin);
      await setAiAllowed(a, true, 'YouTube-szabályt ellenőriztem', admin);
      fetcher([{ items: [thread('A1', '2026-12-18T10:00:00Z'), thread('A2', '2026-12-18T09:00:00Z', { ownReply: true })] }]);
      await syncYoutubeComments({ now: new Date('2026-12-19T10:00:00Z') });
      expect(await openForChat()).toBe(1);
    });

    it('403-nál a hiba a fióknál látszik, a többi rész nem áll le; kulcs nélkül nem fut', async () => {
      await addAccount(acc(), admin);
      fetcher([], 403);
      const r = await syncYoutubeComments({ now: new Date('2026-12-19T10:00:00Z') });
      expect(r.ok).toBe(false);
      expect((await q1<{ last_sync_error: string }>(`SELECT last_sync_error FROM social_accounts`))!.last_sync_error).toMatch(/403/);
      setSocialYoutubeFetchForTests(null);
      const prev = process.env.YOUTUBE_API_KEY;
      delete process.env.YOUTUBE_API_KEY;
      try {
        expect(await socialSyncDue()).toBe(false);
        expect((await syncYoutubeComments()).ok).toBe(false);
      } finally { if (prev !== undefined) process.env.YOUTUBE_API_KEY = prev; }
    });

    it('30 nap után a YouTube-ról letöltött tétel törlődik (API-szabályzat), a kézi marad', async () => {
      const a = await addAccount(acc(), admin);
      fetcher([{ items: [thread('Old', '2026-11-01T10:00:00Z')] }]);
      await syncYoutubeComments({ now: new Date('2026-11-02T10:00:00Z') });
      const m = await addAccount(acc({ platform: 'reddit', externalId: null, name: 'R' }), admin);
      await addManualItem(manual(m), team);
      expect(await purgeOldSocial(new Date('2026-11-30T10:00:00Z'))).toBe(0);
      expect(await purgeOldSocial(new Date('2026-12-03T10:00:00Z'))).toBe(1);
      expect((await q<{ source: string }>(`SELECT source FROM social_items`)).map((x) => x.source)).toEqual(['kezi']);
      void a;
    });
  });

  it('számlálók: új / válaszra vár / sürgős / elküldve', async () => {
    const a = await addAccount(acc({ platform: 'discord', externalId: null, name: 'D' }), admin);
    await setAiAllowed(a, true, 'Discord-szabály ellenőrizve', admin);
    const i1 = await addManualItem(manual(a), team);
    await addManualItem(manual(a, { text: 'nice' }), team);
    await ingestSocial([{ id: i1, priority: 'surgos', priorityReason: 'Elveszett mentés', summary: 's', needsReply: true, reply: 'So sorry! Can you tell us your headset model?', suggestedTask: 'bug' }]);
    expect(await socialCounts()).toEqual({ uj: 1, valaszra_var: 1, jovahagyasra: 1, elkuldve: 0, surgos: 1, ai_var: 1 });
    expect((await listItems({ status: 'jovahagyasra' })).map((x) => x.id)).toEqual([i1]);
    expect((await listItems())[0].id).toBe(i1);   // sürgős elöl
  });
});
