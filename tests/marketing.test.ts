import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator, importCreatorsCsv, setBlocked } from '@/lib/creators';
import { linkThreadsPending } from '@/lib/games';
import { approveContent, approveOutreach, createCampaign, createOutreachDrafts, generateContents, listOutreach, updateContent, updateOutreach } from '@/lib/marketing';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
let gameId = '', game2 = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  await linkThreadsPending(50);
  gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
  game2 = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Rustwood Tactics'`))!.id;
});
afterAll(closePool);
const outCount = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;

describe('creator-megkeresés', () => {
  it('egyenként piszkozat, valódi videóra hivatkozva; kontakt nélkül kézi átvétel; tiltólistás kimarad; nincs duplikált nyitott megkeresés; semmi nem megy ki', async () => {
    const before = await outCount();
    const a = await addCreator({ url: 'https://www.youtube.com/@coopvr', name: 'Coop VR', followers: 15000, focus: ['vr'], businessEmail: 'biz@coopvr.example', emailSource: 'https://www.youtube.com/@coopvr/about' }, userId);
    const b = await addCreator({ url: 'https://www.tiktok.com/@noemail', name: 'No Email', followers: 3000 }, userId);
    const c = await addCreator({ url: 'https://www.tiktok.com/@blocked', name: 'Blocked One', followers: 9000 }, userId);
    await setBlocked(c.id, true, 'leiratkozott', userId);
    await importCreatorsCsv(`channel_url,video_url,published,views,format,title\nhttps://www.youtube.com/@coopvr,https://youtu.be/abc,2026-11-20,5000,long,Best co-op VR games on Quest`, userId);
    const r = await createOutreachDrafts([a.id, b.id, c.id], gameId, 'tesztkulcs', 'xreal', null, userId);
    expect(r.created).toHaveLength(2);
    expect(r.skipped.map((s) => s.reason).join(' ')).toMatch(/tiltólistán/);
    const list = await listOutreach();
    const da = list.find((d) => d.creator_id === a.id)!, db = list.find((d) => d.creator_id === b.id)!;
    expect(da.status).toBe('piszkozat');
    expect(da.body).toContain('Best co-op VR games on Quest');
    expect(da.example_url).toBe('https://youtu.be/abc');
    expect(da.body).toContain('XREAL Games Team');
    expect(db.status).toBe('kezi_atvetel');
    expect(db.body).not.toMatch(/your video|\(none/);                         // mért videó nélkül nem hivatkozik videóra
    expect((await createOutreachDrafts([a.id], gameId, 'preview', 'xreal', null, userId)).skipped[0].reason).toMatch(/már van nyitott/);
    expect(await outCount()).toBe(before);
  });

  it('jóváhagyás verzióhoz kötve; módosítás után új jóváhagyás; kétszeri kattintás nem duplikál; játékcsere frissíti a szöveget', async () => {
    const a = await addCreator({ url: 'https://www.youtube.com/@coopvr2', name: 'Coop Two', businessEmail: 'biz@two.example', emailSource: 'https://x.example/about' }, userId);
    const b = await addCreator({ url: 'https://www.tiktok.com/@noemail2', name: 'No Email Two' }, userId);
    await createOutreachDrafts([a.id, b.id], gameId, 'fizetett', 'arctavia', null, userId);
    const d = (await listOutreach()).find((x) => x.creator_id === a.id)!;
    expect(d.body).not.toMatch(/(\$|€|EUR|USD)\s?\d|\d+\s?(EUR|USD)/);          // fizetett együttműködés: nincs árígéret
    expect(await approveOutreach(d.id, 1, userId)).toEqual({ already: false });
    expect(await approveOutreach(d.id, 1, userId)).toEqual({ already: true });
    const v2 = await updateOutreach(d.id, 1, { body: d.body + '\nP.S.' }, userId);
    expect(v2).toBe(2);
    const after = (await listOutreach()).find((x) => x.id === d.id)!;
    expect(after).toMatchObject({ status: 'piszkozat', approved_version: null });
    await expect(approveOutreach(d.id, 1, userId)).rejects.toThrow(/közben változott/);
    const v3 = await updateOutreach(d.id, 2, { gameId: game2 }, userId);
    const swapped = (await listOutreach()).find((x) => x.id === d.id)!;
    expect(v3).toBe(3);
    expect(swapped.game_name).toBe('Rustwood Tactics');
    expect(swapped.subject).toContain('Rustwood Tactics');
    const nd = (await listOutreach()).find((x) => x.creator_id === b.id)!;
    await expect(approveOutreach(nd.id, 1, userId)).rejects.toThrow(/kézi átvétel/);
  });
});

describe('Marketing Studio', () => {
  it('brief + kéthetes naptár; öt csatorna tartalma; Discordon nincs tömeges ping; a jóváhagyottat az újragenerálás nem írja felül', async () => {
    const id = await createCampaign(gameId, 'arctavia', { usp: 'co-op lantern exploration @everyone', cta: 'Wishlist now', storeLink: 'https://store.steampowered.com/app/1/' }, userId);
    const cal = (await q1<{ calendar: { day: number }[] }>(`SELECT calendar FROM campaigns WHERE id = $1`, [id]))!.calendar;
    expect(cal.length).toBeGreaterThan(10);
    expect(Math.max(...cal.map((c) => c.day))).toBe(14);
    await generateContents(id, userId);
    const rows = await q<{ id: string; channel: string; content: Record<string, unknown>; version: number }>(`SELECT id, channel, content, version FROM campaign_contents WHERE campaign_id = $1 ORDER BY channel`, [id]);
    expect(rows.map((r) => r.channel)).toEqual(['discord', 'instagram', 'reddit', 'tiktok', 'youtube']);
    expect(JSON.stringify(rows.find((r) => r.channel === 'discord')!.content)).not.toMatch(/@everyone|@here/);
    const posts = (rows.find((r) => r.channel === 'reddit')!.content.posts as { subreddit: string }[]);
    expect(new Set(posts.map((p) => p.subreddit)).size).toBe(posts.length);
    const tk = rows.find((r) => r.channel === 'tiktok')!;
    expect(tk.content.hookA).not.toBe(tk.content.hookB);
    await approveContent(tk.id, tk.version, userId);
    await generateContents(id, userId);
    expect((await q1<{ status: string; version: number }>(`SELECT status, version FROM campaign_contents WHERE id = $1`, [tk.id]))).toMatchObject({ status: 'jovahagyva', version: 1 });
    await updateContent(tk.id, 1, { ...tk.content, cta: 'Play the demo' }, userId);
    expect((await q1<{ status: string; approved_version: number | null }>(`SELECT status, approved_version FROM campaign_contents WHERE id = $1`, [tk.id]))).toMatchObject({ status: 'tervezet', approved_version: null });
  });
});
