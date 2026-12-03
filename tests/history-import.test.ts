import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { createFollowUps } from '@/lib/followup';
import { forwardToTeam } from '@/lib/forward';
import { importStats, importStep, retryFailed, startImport } from '@/lib/history-import';
import { getThread, markThreadRead, markThreadUnread, processThread, syncInbox } from '@/lib/inbox';
import { maskKeys } from '@/lib/keys';
import { GmailProvider } from '@/lib/mail/gmail-provider';
import { cleanSlateV1 } from '@/lib/maintenance';
import { overview } from '@/lib/overview';
import { setSecret } from '@/lib/secrets';
import { trackPending } from '@/lib/tracking';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

const env = { ...process.env };
let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals(); });
afterAll(closePool);

const ago = (days: number) => new Date(Date.now() - days * 86400_000);
async function mail(id: string, th: string, dir: 'in' | 'out', from: string, to: string[], subject: string, body: string, at: Date, o: { unread?: boolean; spam?: boolean } = {}) {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, headers, sent_at, unread, spam)
           VALUES ($1,$2,$3,$4,'X',$5,'{}',$6,$7,'{}',$8,$9,$10)`, [id, th, dir, from, to, subject, body, at, o.unread ?? false, o.spam ?? false]);
}
/** Régi (30 napnál régebbi) levelezés, amit a rendszeres szinkron nem lát – csak a teljes import. */
async function oldMailbox() {
  await mail('h1', 'th-old-read', 'in', 'kim@oldstudio.example', ['info@arctavia.games'], 'Pitch: Frost Hollow (VR)', 'Hi, our VR game Frost Hollow has a playable build: https://x.example/build.zip', ago(50), { unread: false });
  await mail('h2', 'th-old-unread', 'in', 'ana@unread.example', ['info@arctavia.games'], 'Question about publishing terms', 'Hi, what revenue share do you usually offer for PC games?', ago(45), { unread: true });
  await mail('h3', 'th-old-sent', 'out', 'info@arctavia.games', ['lee@phone.example'], 'Intro – Arctavia publishing', 'Hi Lee, nice to meet you at the expo. Could you send the deck?', ago(40));
  await mail('h4', 'th-internal', 'in', 'mark.ablonczy@arctavia.games', ['info@arctavia.games'], 'Frost Hollow teszt', 'Kipróbáltam a Frost Hollow buildet: a mozgás jó, a menü lassú.', ago(39), { unread: true });
  await mail('h5', 'th-spam', 'in', 'win@lottery.example', ['info@arctavia.games'], 'You won!!!', 'Claim now', ago(42), { spam: true });
  await mail('h6', 'th-recent-sent', 'out', 'info@arctavia.games', ['joe@mobile.example'], 'Follow-up from my phone', 'Hi Joe, sending this from my phone – any update on the build?', ago(5));
}
async function runImport() {
  await startImport(userId);
  for (let i = 0; i < 20; i++) { const r = await importStep(25); if (!r || r.finished) break; }
}

describe('teljes előzmény-import', () => {
  it('minden szálat behoz (spam nélkül), lapozva; régi levélre nincs tervezet; olvasottság megmarad; levelet nem küld', async () => {
    await q(`UPDATE app_settings SET value = to_jsonb($1::text) WHERE key = 'history.cutoff'`, [new Date(Date.now() - 3600_000).toISOString()]);
    await oldMailbox();
    const outBefore = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n;
    await syncInbox();
    expect(await q1(`SELECT 1 FROM mail_threads WHERE provider_thread_id = 'th-old-read'`)).toBeNull();     // 30 napon túl: csak az import látja
    await runImport();
    const s = await importStats();
    const expected = (await q1<{ n: number }>(`SELECT count(DISTINCT provider_thread_id)::int AS n FROM demo_mailbox WHERE NOT spam AND provider_thread_id NOT LIKE 'sent-%'`))!.n;
    expect(s.state?.status).toBe('kesz');
    expect(s.queue.total).toBe(expected);
    expect(s.percent).toBe(100);
    expect(s.threads.total).toBe(expected);
    expect(await q1(`SELECT 1 FROM mail_threads WHERE provider_thread_id = 'th-spam'`)).toBeNull();
    const t = (id: string) => q1<{ id: string; state: string; unread: boolean; imported: boolean; internal: boolean; category: string; no_reply_reason: string }>(`SELECT * FROM mail_threads WHERE provider_thread_id = $1`, [id]);
    const read = (await t('th-old-read'))!, unread = (await t('th-old-unread'))!, internal = (await t('th-internal'))!, sent = (await t('th-old-sent'))!;
    expect(read).toMatchObject({ imported: true, unread: false, state: 'nem_igenyel' });
    expect(read.no_reply_reason).toMatch(/Előzmény/);
    expect(unread).toMatchObject({ imported: true, unread: true, state: 'valaszra_var' });      // olvasatlan marad, az Újak között
    expect(internal).toMatchObject({ internal: true, category: 'tajekoztato', unread: true });   // Márk levele: belső, olvasatlan, mint a Gmailben
    expect(sent.state).toBe('megvalaszolva');                                                 // telefonról / Gmailből küldött levél is bejön
    expect(await q1(`SELECT 1 FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.imported`)).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out'`))!.n).toBe(outBefore);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE unread AND direction = 'in' AND provider_thread_id IN ('th-old-read','th-old-unread','th-internal')`))!.n).toBe(2);
    // kérésre (gomb) mégis készül tervezet a régi levélre
    await processThread(read.id, { ignoreHistory: true });
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [read.id])).toBeTruthy();
    await q(`UPDATE drafts SET status = 'elvetve' WHERE thread_id = $1`, [read.id]);
    // az importált régi levelezésre nincs automatikus utánkövetés és projektlétrehozás
    await createFollowUps();
    expect(await q1(`SELECT 1 FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.provider_thread_id = 'th-recent-sent'`)).toBeNull();
    const projectsBefore = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM projects`))!.n;
    await trackPending(50);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM projects`))!.n).toBe(projectsBefore);
    // újrafuttatás: nincs duplikáció
    const msgs = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages`))!.n;
    await runImport();
    await syncInbox();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_messages`))!.n).toBe(msgs);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads`))!.n).toBe(expected);
  });

  it('a hibás elem újrapróbálható, és ami nem létezik, kihagyva jelölődik', async () => {
    await q(`INSERT INTO import_queue (provider_thread_id, status, attempts, error) VALUES ('nincs-ilyen', 'hiba', 5, 'teszt')`);
    expect((await importStats()).failures).toHaveLength(1);
    expect(await retryFailed(userId)).toBe(1);
    await runImport();
    expect((await q1<{ status: string }>(`SELECT status FROM import_queue WHERE provider_thread_id = 'nincs-ilyen'`))!.status).toBe('kihagyva');
  });
});

describe('törlés az appból', () => {
  it('régebbi levél (pl. importból) nem hozza vissza a törölt szálat, a törlés utáni új levél igen; a Gmailben nem töröl', async () => {
    const th = (await q1<{ id: string; provider_thread_id: string }>(`SELECT id, provider_thread_id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!;
    const { threadAction } = await import('@/lib/inbox');
    await threadAction(th.id, { type: 'torles' }, userId);
    await mail('old-x', th.provider_thread_id, 'in', 'mira@brightmoth.example', ['info@arctavia.games'], 'Re: older', 'An older message found by the import.', ago(20));
    await syncInbox();
    expect((await q1<{ hidden: boolean }>(`SELECT hidden_at IS NOT NULL AS hidden FROM mail_threads WHERE id = $1`, [th.id]))!.hidden).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1`, [th.provider_thread_id]))!.n).toBeGreaterThan(1);   // a postafiókban megvan
    await mail('new-x', th.provider_thread_id, 'in', 'mira@brightmoth.example', ['info@arctavia.games'], 'Re: new', 'A new reply after deletion.', ago(-0.001));
    await syncInbox();
    expect((await q1<{ hidden: boolean }>(`SELECT hidden_at IS NOT NULL AS hidden FROM mail_threads WHERE id = $1`, [th.id]))!.hidden).toBe(false);
  });
});

describe('olvasottság', () => {
  it('megnyitás nem változtat; kézi jelölés kétirányú; a Gmailben olvasott itt is olvasott lesz', async () => {
    const th = (await q1<{ id: string; provider_thread_id: string; unread: boolean }>(`SELECT id, provider_thread_id, unread FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!;
    expect(th.unread).toBe(true);
    await getThread(th.id, { admin: true });
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [th.id]))!.unread).toBe(true);
    await markThreadRead(th.id);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread AND direction = 'in'`, [th.provider_thread_id]))!.n).toBe(0);
    await markThreadUnread(th.id);
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [th.id]))!.unread).toBe(true);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE provider_thread_id = $1 AND unread AND direction = 'in'`, [th.provider_thread_id]))!.n).toBe(1);
    // a postafiókban (Gmail) elolvassák → a szinkron után itt is olvasott
    await q(`UPDATE demo_mailbox SET unread = false WHERE provider_thread_id = $1`, [th.provider_thread_id]);
    await syncInbox();
    expect((await q1<{ unread: boolean }>(`SELECT unread FROM mail_threads WHERE id = $1`, [th.id]))!.unread).toBe(false);
  });
});

describe('kulcsok csak adminnak', () => {
  it('nem admin: kitakarva a levélben, a Ma oldalon és a Márknak továbbított levélben', async () => {
    const th = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern%'`))!.id;
    const admin = (await getThread(th, { admin: true }))!;
    expect(admin.keys.map((k) => k.code)).toEqual(['LDR7K-9QX2M-4TZ8P']);
    const member = (await getThread(th, { admin: false }))!;
    expect(member.keys).toEqual([]);
    expect(member.messages.map((m) => m.body_text).join('\n')).not.toContain('LDR7K-9QX2M-4TZ8P');
    expect(member.messages.map((m) => m.body_text).join('\n')).toContain('[kulcs – csak adminnak látható]');
    const o = await overview({ admin: false });
    expect(JSON.stringify(o)).not.toContain('LDR7K-9QX2M-4TZ8P');
    await forwardToTeam(th, '', userId);
    const fw = await q1<{ body_text: string }>(`SELECT body_text FROM demo_mailbox WHERE subject LIKE 'Fwd:%Lantern%'`);
    expect(fw!.body_text).not.toContain('LDR7K-9QX2M-4TZ8P');
    expect(maskKeys('> Steam key: LDR7K-9QX2M-4TZ8P')).not.toContain('LDR7K');                // idézett sorban is
  });
});

describe('„tiszta lap” a határidő után', () => {
  it('határidő előtt nem fut; utána a régi, nem szerkesztett AI-tervezetek elavulnak; csak egyszer', async () => {
    const cutoff = new Date(Date.now() + 3600_000);
    await q(`UPDATE app_settings SET value = to_jsonb($1::text) WHERE key = 'history.cutoff'`, [cutoff.toISOString()]);
    const active = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE status = 'aktiv'`))!.n;
    expect(active).toBeGreaterThan(0);
    expect(await cleanSlateV1(new Date())).toBeNull();
    const r = await cleanSlateV1(new Date(cutoff.getTime() + 60_000));
    expect(r!.drafts).toBe(active);
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM drafts WHERE status = 'aktiv'`))!.n).toBe(0);
    expect(await cleanSlateV1(new Date(cutoff.getTime() + 120_000))).toBeNull();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM demo_mailbox WHERE direction = 'out' AND provider_message_id LIKE 'demo-out-%'`))!.n).toBe(0);
  });
});

describe('Gmail-adapter: teljes listázás, History API', () => {
  it('lapoz, spam/kuka nélkül kér; a spam és kuka levelet kihagyja; a túl régi History-pontnál teljes listázásra vált', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'csec';
    await setSecret('gmail', { refreshToken: 'rt', email: 'info@arctavia.games', connectedAt: 'x' }, null);
    const urls: string[] = [];
    const msg = (id: string, labels: string[]) => ({ id, threadId: 't1', labelIds: labels, internalDate: String(Date.now()), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'A <a@x.example>' }, { name: 'Subject', value: 'S' }], body: { data: Buffer.from('hi').toString('base64url') } } });
    let historyGone = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }));
      if (url.endsWith('/profile')) return new Response(JSON.stringify({ emailAddress: 'info@arctavia.games', historyId: '900' }));
      if (url.includes('/threads?')) return new Response(JSON.stringify(url.includes('pageToken=p2') ? { threads: [{ id: 't3' }] } : { threads: [{ id: 't1' }, { id: 't2' }], nextPageToken: 'p2', resultSizeEstimate: 3 }));
      if (url.includes('/history?')) return historyGone ? new Response('{"error":{"code":404}}', { status: 404 })
        : new Response(JSON.stringify({ history: [{ messages: [{ id: 'm1', threadId: 't1' }] }, { messages: [{ id: 'm9', threadId: 't9' }, { id: 'm1', threadId: 't1' }] }], historyId: '950' }));
      if (url.includes('/threads/t1')) return new Response(JSON.stringify({ id: 't1', historyId: '5', messages: [msg('m1', ['INBOX', 'UNREAD']), msg('m2', ['SPAM']), msg('m3', ['TRASH'])] }));
      return new Response('{"error":{"code":404}}', { status: 404 });
    }));
    const g = new GmailProvider({ clientId: 'cid', clientSecret: 'csec', refreshToken: '' });
    const p1 = await g.listThreadIds(null);
    expect(p1).toEqual({ ids: ['t1', 't2'], next: 'p2', estimate: 3 });
    expect(decodeURIComponent(urls.find((u) => u.includes('/threads?'))!)).toContain('-in:spam -in:trash');
    expect((await g.listThreadIds('p2')).next).toBeNull();
    const t = (await g.fetchThread('t1'))!;
    expect(t.messages.map((m) => m.providerMessageId)).toEqual(['m1']);
    expect(t.messages[0].unread).toBe(true);
    expect(await g.fetchThread('t404')).toBeNull();
    expect(await g.currentCursor()).toBe('900');
    expect(await g.changesSince('800')).toEqual({ threadIds: ['t1', 't9'], cursor: '950' });
    historyGone = true;
    expect(await g.changesSince('1')).toBeNull();
  }, 20_000);
});
