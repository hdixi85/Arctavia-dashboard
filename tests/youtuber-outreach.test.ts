import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAiMode, setAIProviderForTests } from '@/lib/ai';
import { setBlocked } from '@/lib/creators';
import { linkThreadsPending } from '@/lib/games';
import { createIngestKey, pendingForChat } from '@/lib/ingest';
import { requestSearch } from '@/lib/influencers';
import { createOutreachDrafts, queueOutreach, updateOutreach } from '@/lib/outreach';
import { MONEY, okResult, okStates } from '@/lib/outreach-requests';
import { apiDenied } from '@/lib/permissions';
import { GET as infGET, POST as infPOST } from '@/app/api/ingest/influencers/route';
import { GET as outGET, POST as outPOST } from '@/app/api/ingest/outreach/route';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/**
 * YouTuber-felkutatás → megkeresés (Dani 2026-12-18): „Felkutat, levelet még nem ír, de ha leokézom, felveszi a listára és ír nekik”, „Elküldöm gombbal legyen”.
 * OK → Creator-lista + kérés a Claude-nak; a Claude levelét az app ellenőrzi és piszkozatként menti – semmi nem megy ki magától.
 */
let uid = '', gameId = '';
const prevProvider = process.env.AI_PROVIDER;
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  uid = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  await linkThreadsPending(50);
  gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
  process.env.AI_PROVIDER = 'anthropic'; process.env.ANTHROPIC_API_KEY = 'x';
  setAIProviderForTests(null);
  await setAiMode('kulso');
});
afterEach(async () => { process.env.AI_PROVIDER = prevProvider; delete process.env.ANTHROPIC_API_KEY; await setAiMode('api').catch(() => {}); setAIProviderForTests(null); });
afterAll(closePool);

const req = (url: string, key: string | null, body?: unknown) => new Request('http://x' + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
const FS = { FS: { cim: 'Feedspot – VR YouTube', url: 'https://videos.feedspot.com/vr_youtube_channels/' } };
const outMails = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND (headers->>'X-Arctavia-Send-Id' LIKE 'outreach-%' OR 'biz@questguy.example' = ANY(to_addrs))`))!.n;

/** Egy creator-keresés a Claude betöltésével; visszaadja a találatok id-jét név szerint. */
async function found(key: string, withGame = true) {
  const sid = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 20, gameId: withGame ? gameId : null }, uid);
  const sorok = [
    { nev: 'Quest Guy', handle: 'questguy', url: 'https://www.youtube.com/@questguy', forras: 'FS', rel: ['FS'], temak: 'Quest roguelikes', email: 'biz@questguy.example', email_forras: 'FS' },
    { nev: 'No Mail', handle: 'nomail', url: 'https://www.youtube.com/@nomail', forras: 'FS', rel: ['FS'] },
  ];
  const r = await (await infPOST(req('/api/ingest/influencers', key, { requestId: sid, csomag: [{ hardware: 'vr', channel: 'youtube', label: 'teszt', data: { lekeres: '2026-12-18', forrasok: FS, sorok } }] }))).json();
  expect(r.ok).toBe(true);
  const rows = await q<{ id: string; name: string }>(`SELECT id, name FROM influencer_results WHERE search_id = $1`, [sid]);
  return { sid, ids: Object.fromEntries(rows.map((x) => [x.name, x.id])) as Record<string, string> };
}

describe('pénz-szűrő (tiszta függvény)', () => {
  it('pénz: pénznem, díj-szó számmal; nem pénz: Minecraft, frame rate, 4K, árnyék', () => {
    for (const t of ['$500 for a video', 'a fee of 300', 'díj 20 000 Ft', 'ár 5000', '500 EUR', '€50', 'budget: 2000']) expect(MONEY.test(t), t).toBe(true);
    for (const t of ['Minecraft fans', 'left 3 days ago', 'frame rate 90', 'runs in 4K', 'árnyék 3', 'Kedves árus', 'soft launch 2']) expect(MONEY.test(t), t).toBe(false);
  });
});

describe('jogosultság', () => {
  it('az „OK – felvesz és megkeres” csak Admin / Csapattag (mint a küldés)', () => {
    const koz = { role: 'kozremukodo' as const }, csap = { role: 'csapattag' as const };
    expect(apiDenied(koz, 'POST', '/api/influencers/results/00000000-0000-4000-8000-000000000000/ok')).toMatch(/Csapattag kérhet/);
    expect(apiDenied(csap, 'POST', '/api/influencers/results/00000000-0000-4000-8000-000000000000/ok')).toBeNull();
    expect(apiDenied(koz, 'POST', '/api/influencers/results/00000000-0000-4000-8000-000000000000/add')).toBeNull();   // a puszta felvétel marad
  });
});

describe('YouTuber-felkutatás játékhoz', () => {
  it('a keresés játékhoz köthető; a Claude megkapja a játék adatait; nem létező játék → játék nélkül', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const a = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 20, gameId }, uid);
    const b = await requestSearch({ hardware: 'vr', channels: ['youtube'], language: 'en', perChannel: 20, gameId: '00000000-0000-4000-8000-000000000000' }, uid);
    expect((await q1<{ game_id: string | null }>(`SELECT game_id FROM influencer_searches WHERE id = $1`, [a]))!.game_id).toBe(gameId);
    expect((await q1<{ game_id: string | null }>(`SELECT game_id FROM influencer_searches WHERE id = $1`, [b]))!.game_id).toBeNull();
    const g = await (await infGET(req('/api/ingest/influencers', key))).json();
    expect(g.requests[0].game).toMatchObject({ name: 'Lantern Drift' });
    expect(g.requests[1].game).toBeNull();
    expect(g.howTo.join('\n')).toMatch(/Ha a kérésnél van game/);
  });
});

describe('OK → Creator-lista + a Claude írja a levelet', () => {
  it('OK: creator felvéve, kérés a Claude-ra vár; másodszor nem kér újat; a pendingben és az állapotban látszik; levél nem megy ki', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const { ids } = await found(key);
    const r = await okResult(ids['Quest Guy'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    expect(r.requestId).toBeTruthy();
    expect(r.skipped).toBeNull();
    const c = await q1<{ name: string; business_email: string | null }>(`SELECT name, business_email FROM creators WHERE id = $1`, [r.creatorId]);
    expect(c).toMatchObject({ name: 'Quest Guy', business_email: 'biz@questguy.example' });
    const again = await okResult(ids['Quest Guy'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    expect(again.requestId).toBeNull();
    expect(again.skipped).toMatch(/a Claude már írja/);
    expect((await okStates([ids['Quest Guy']]))[ids['Quest Guy']].status).toBe('chatre_var');
    expect((await pendingForChat()).outreachRequests.open).toBe(1);
    expect(await q(`SELECT 1 FROM outreach_drafts`)).toHaveLength(0);
    expect(await outMails()).toBe(0);
    await expect(okResult(ids['Quest Guy'], { gameId: '00000000-0000-4000-8000-000000000000', goal: 'bemutatkozas', brand: 'arctavia' }, uid)).rejects.toThrow(/Nincs ilyen játék/);
  });

  it('GET /api/ingest/outreach: kulcs nélkül 401; kulccsal a kérés a creator és a játék adataival, aláírással és a szabályokkal', async () => {
    expect((await outGET(req('/api/ingest/outreach', null))).status).toBe(401);
    expect((await outPOST(req('/api/ingest/outreach', null, { items: [] }))).status).toBe(401);
    const { key } = await createIngestKey(uid, 'teszt');
    const { ids } = await found(key);
    const { requestId } = await okResult(ids['Quest Guy'], { gameId, goal: 'tesztkulcs', brand: 'xreal' }, uid);
    const g = await (await outGET(req('/api/ingest/outreach', key))).json();
    expect(g.remaining).toBe(1);
    expect(g.requests[0]).toMatchObject({ requestId, goal: 'tesztkulcs', creator: { name: 'Quest Guy', foundOn: 'YouTube', topics: 'Quest roguelikes' }, game: { name: 'Lantern Drift' } });
    expect(g.requests[0].signature).toContain('XREAL Games');
    const how = g.howTo.join('\n');
    expect(how).toMatch(/PISZKOZAT/);
    expect(how).toMatch(/SOHA/);
    expect(how).toMatch(/Te semmit nem küldesz/);
    expect(g.submit).toBe('/api/ingest/outreach');
  });

  it('POST: kitöltendő rész, ár / díj, kitalált százalék, túl rövid → elutasítva; jó levél → piszkozat Márk CC-vel, aláírással; semmi nem megy ki; „Elküldöm” = sorba áll', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const { ids } = await found(key);
    const { requestId } = await okResult(ids['Quest Guy'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    const base = 'Hi Quest Guy,\n\nWe are Arctavia, an indie publisher. We loved your Quest roguelike videos and think Lantern Drift could be a great fit for your channel.';
    const post = async (it: Record<string, unknown>) => (await (await outPOST(req('/api/ingest/outreach', key, { items: [{ requestId, ...it }] }))).json()).results[0];
    expect((await post({ subject: 'Lantern Drift', body: `${base}\n\nBest, [név]` })).reason).toMatch(/Kitöltendő/);
    expect((await post({ subject: 'Lantern Drift', body: `${base}\n\nWe can offer $500 for a video.` })).reason).toMatch(/Ár, díj/);
    expect((await post({ subject: 'Lantern Drift', body: `${base}\n\nOur fee would be 300.` })).reason).toMatch(/Ár, díj/);
    expect((await post({ subject: 'Lantern Drift', body: `${base}\n\n95% of players loved it.` })).reason).toMatch(/nincs a játék adataiban/);
    expect((await post({ subject: 'Hi', body: 'Short.' })).reason).toMatch(/túl rövid/);
    expect((await okStates([ids['Quest Guy']]))[ids['Quest Guy']].status).toBe('chatre_var');   // elutasítás után is vár
    const ok = await post({ subject: 'Lantern Drift – a VR roguelike for your channel', body: `${base}\n\nWould you like to take a look?` });
    expect(ok.ok).toBe(true);
    const d = await q1<{ id: string; version: number; status: string; to_email: string; cc: string[]; body: string; mode: string; created_by: string }>(`SELECT id, version, status, to_email, cc, body, mode, created_by FROM outreach_drafts WHERE id = $1`, [ok.draftId]);
    expect(d).toMatchObject({ status: 'piszkozat', to_email: 'biz@questguy.example', cc: ['mark.ablonczy@arctavia.games'], mode: 'ai', created_by: uid });
    expect(d!.body).toContain('Arctavia');
    expect(d!.body.endsWith('\n\nBest regards,\nThe Arctavia Team')).toBe(true);   // az aláírás hiányzott → az app hozzátette
    const st = (await okStates([ids['Quest Guy']]))[ids['Quest Guy']];
    expect(st).toMatchObject({ status: 'kesz', draftId: ok.draftId });
    expect(await outMails()).toBe(0);
    // ugyanarra a kérésre másodszor nem lesz új piszkozat
    expect((await post({ subject: 'Again', body: `${base}\n\nAgain?` })).reason).toMatch(/Nincs ilyen váró kérés/);
    // „Elküldöm”: jóváhagyás + sorba állítás egy lépésben (a worker küldi, napi limittel)
    const qd = await queueOutreach([{ id: d!.id, version: d!.version }], uid);
    expect(qd.queued).toEqual([d!.id]);
    expect((await q1<{ status: string }>(`SELECT status FROM outreach_drafts WHERE id = $1`, [d!.id]))!.status).toBe('sorban');
    // külső módban a játékcsere nem íratja át a demó-íróval a Claude levelét
    const other = (await q1<{ id: string }>(`SELECT id FROM games WHERE id <> $1 AND merged_into IS NULL AND deleted_at IS NULL LIMIT 1`, [gameId]))!.id;
    const draft2 = await q1<{ id: string; version: number }>(`SELECT id, version FROM outreach_drafts WHERE id = $1`, [d!.id]);
    await q(`UPDATE outreach_drafts SET status = 'piszkozat' WHERE id = $1`, [draft2!.id]);
    await expect(updateOutreach(draft2!.id, draft2!.version, { gameId: other }, uid)).rejects.toThrow(/a Claude írja újra/);
  });

  it('kihagyás: a Claude kihagyja → „kihagyva” okkal; közben tiltólistára került → nem lesz piszkozat; e-mail nélkül → kézi átvétel', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const { ids } = await found(key);
    const a = await okResult(ids['Quest Guy'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    const b = await okResult(ids['No Mail'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    const body = 'Hi,\n\nWe are Arctavia, an indie publisher, and we think Lantern Drift could be a great fit for your channel. Would you like to take a look?';
    let r = await (await outPOST(req('/api/ingest/outreach', key, { items: [{ requestId: a.requestId, skip: true, reason: 'Nincs elég adat a játékról.' }] }))).json();
    expect(r.results[0].ok).toBe(true);
    expect((await okStates([ids['Quest Guy']]))[ids['Quest Guy']]).toMatchObject({ status: 'kihagyva', note: 'Nincs elég adat a játékról.' });
    // tiltólista a kérés és a megírás között
    await setBlocked(b.creatorId, true, 'teszt', uid);
    r = await (await outPOST(req('/api/ingest/outreach', key, { items: [{ requestId: b.requestId, subject: 'Lantern Drift', body }] }))).json();
    expect(r.results[0].reason).toMatch(/tiltólistán/);
    expect((await okStates([ids['No Mail']]))[ids['No Mail']].status).toBe('kihagyva');
    expect(await q(`SELECT 1 FROM outreach_drafts`)).toHaveLength(0);
    // tiltólistás creatorra az OK nem kér levelet (a Creator-listán marad)
    const blockedOk = await okResult(ids['No Mail'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    expect(blockedOk).toMatchObject({ requestId: null, skipped: expect.stringMatching(/tiltólistán/) });
    // e-mail nélküli creator: piszkozat helyett kézi átvétel
    await setBlocked(b.creatorId, false, 'teszt', uid);
    const b2 = await okResult(ids['No Mail'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    r = await (await outPOST(req('/api/ingest/outreach', key, { items: [{ requestId: b2.requestId, subject: 'Lantern Drift', body }] }))).json();
    expect(r.results[0].ok).toBe(true);
    expect((await q1<{ status: string; to_email: string | null }>(`SELECT status, to_email FROM outreach_drafts WHERE id = $1`, [r.results[0].draftId]))).toMatchObject({ status: 'kezi_atvetel', to_email: null });
    expect(r.remaining).toBe(0);
  });

  it('Lista fül, külső mód: az AI-s megkeresést a Claude írja (nem a demó-író); a „sablon szó szerint” azonnal kész', async () => {
    const { key } = await createIngestKey(uid, 'teszt');
    const { ids } = await found(key, false);
    const { creatorId } = await okResult(ids['Quest Guy'], { gameId, goal: 'bemutatkozas', brand: 'arctavia' }, uid);
    // az OK kérését kihagyjuk, hogy a Lista fül újra kérhessen
    await q(`UPDATE outreach_requests SET status = 'kihagyva'`);
    const r = await createOutreachDrafts([creatorId], gameId, 'preview', 'arctavia', null, uid);
    expect(r.created).toHaveLength(0);
    expect(r.requested).toHaveLength(1);
    expect(await q(`SELECT 1 FROM outreach_drafts`)).toHaveLength(0);
    const g = await (await outGET(req('/api/ingest/outreach', key))).json();
    expect(g.requests.map((x: { requestId: string }) => x.requestId)).toEqual(r.requested);
  });
});
