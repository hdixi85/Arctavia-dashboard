import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import {
  DEV_AUTO_HOURS, devAutoSettings, devOutreachAutoTick, devOutreachSendTick, ingestDevOutreach, listDevOutreach, notInterestedDev, requestDevOutreach,
  sendDevOutreach, setDevAuto, stopDevAuto, updateDevOutreach,
} from '@/lib/dev-outreach';
import { setMailProviderForTests } from '@/lib/mail';
import { createGame } from '@/lib/games';
import { createIngestKey } from '@/lib/ingest';
import { setStop } from '@/lib/stops';
import { addOptout } from '@/lib/optout';
import { decideScout } from '@/lib/scout-vr';
import { clearWebVerifyCache, setWebVerifyForTests } from '@/lib/web-verify';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '', keyId = '', gameId = '';
const PROFILE = (email: string | null) => ({ developerType: 'studio', developerName: 'Nova Forge', typeEvidence: null, website: { text: 'Kis oslói stúdió.', url: 'https://novaforge.example/about', quote: 'Nova Forge Studio is a team of 6 developers based in Oslo' },
  prevGames: [], publishers: [], studioFacts: [], potential: 'Ígéretes.', contact: email ? { email, url: 'https://novaforge.example/about' } : null, dropped: 0 });

async function scoutGame(name: string, email: string | null): Promise<string> {
  const id = await createGame({ name, origin: 'scout', platforms: ['Quest'], vr: true, developer: `${name} Studio` });
  await q(`UPDATE games SET scout_profile = $2 WHERE id = $1`, [id, JSON.stringify(PROFILE(email))]);
  await decideScout(id, 'erdekel', userId);
  return id;
}
const GOOD = { subject: 'Ember Tide – publishing chat?', body: 'Hi Nova Forge team,\n\nWe are Arctavia, a publisher focused on VR games. Ember Tide caught our eye on the Meta Quest store – the co-op crafting loop looks great.\n\nWould you be open to a short call about publishing, and is there a playable build we could try?\n\nBest regards,\nThe Arctavia Team' };
const sentMails = () => q<{ to_addrs: string[]; cc_addrs: string[]; subject: string }>(`SELECT to_addrs, cc_addrs, subject FROM demo_mailbox WHERE direction = 'out' AND headers->>'X-Arctavia-Send-Id' LIKE 'devout-%' ORDER BY sent_at`);
const row = (id: string) => q1<{ status: string; version: number; to_email: string | null; email_source: string; note: string; provider_thread_id: string | null; last_error: string | null }>(
  `SELECT status, version, to_email, email_source, note, provider_thread_id, last_error FROM dev_outreach WHERE id = $1`, [id]);

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  keyId = (await createIngestKey(userId, 'teszt')).id;
  gameId = await scoutGame('Ember Tide', 'biz@novaforge.example');
  clearWebVerifyCache();
  setWebVerifyForTests((async (u: string) => {
    const pages: Record<string, string> = {
      'https://other.example/contact': '<p>For business inquiries contact hello@other.example any time.</p>',
    };
    return pages[u] ? new Response(pages[u], { headers: { 'content-type': 'text/html' } }) : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
  }) as unknown as typeof fetch, async () => ['93.184.216.34']);
});
afterEach(() => { setMailProviderForTests(undefined); setWebVerifyForTests(null); delete process.env.OUTREACH_DAILY_LIMIT; });
afterAll(closePool);

/**
 * Fejlesztő-megkeresés 12 órás automatikus küldéssel (migráció 107; Dani 2026-12-21: „ezeknel 12ora legyen”, 2026-12-22: „Igen mehet”, napi 10).
 * Tudatos eltérés a „megkeresés soha nem automatikus” szabálytól – a korlátokat ezek a tesztek őrzik.
 */
const makeDue = (id: string) => q(`UPDATE dev_outreach SET auto_send_at = now() - interval '1 minute' WHERE id = $1 AND auto_send_at IS NOT NULL`, [id]);
const auto = (id: string) => q1<{ auto_send_at: Date | null; auto_queued_at: Date | null; approved_by: string | null; note: string }>(`SELECT auto_send_at, auto_queued_at, approved_by, note FROM dev_outreach WHERE id = $1`, [id]);
async function draft(game = gameId) {
  const { id } = await requestDevOutreach(game, userId);
  await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
  return id;
}

describe('12 órás automatikus küldés', () => {
  it('alapból bekapcsolva, napi 10; igazolt címnél 12 óra múlva sorba áll, Márk CC-vel megy ki, a jóváhagyó üres (magától)', async () => {
    expect(await devAutoSettings()).toEqual({ enabled: true, dailyMax: 10 });
    const id = await draft();
    const a0 = (await auto(id))!;
    const h = (a0.auto_send_at!.getTime() - Date.now()) / 3_600_000;
    expect(h).toBeGreaterThan(DEV_AUTO_HOURS - 0.1); expect(h).toBeLessThanOrEqual(DEV_AUTO_HOURS);
    expect(await devOutreachAutoTick()).toEqual({ queued: 0, skipped: 0, capped: 0 });   // még nem járt le
    expect((await row(id))!.status).toBe('piszkozat');
    await makeDue(id);
    expect(await devOutreachAutoTick()).toEqual({ queued: 1, skipped: 0, capped: 0 });
    expect((await row(id))!.status).toBe('sorban');
    const a1 = (await auto(id))!;
    expect(a1.auto_queued_at).not.toBeNull(); expect(a1.approved_by).toBeNull(); expect(a1.auto_send_at).toBeNull();
    expect(await devOutreachSendTick()).toBe('kuldve');
    const m = await sentMails();
    expect(m).toHaveLength(1); expect(m[0].to_addrs).toEqual(['biz@novaforge.example']); expect(m[0].cc_addrs).toEqual(['mark.ablonczy@arctavia.games']);
    expect(await q1(`SELECT 1 FROM audit_log WHERE action = 'dev_outreach_auto_queued' AND entity_id = $1`, [id])).toBeTruthy();
    expect((await listDevOutreach()).find((x) => x.id === id)!.auto_queued_at).not.toBeNull();
  });

  it('ha hozzányúlsz, nem megy ki magától: átírás, „Ne küldd magától”, „Nem érdekel”', async () => {
    const id = await draft();
    await updateDevOutreach(id, (await row(id))!.version, { body: GOOD.body.replace('looks great', 'looks lovely') }, userId);
    expect((await auto(id))!.auto_send_at).toBeNull();
    await makeDue(id);
    expect((await devOutreachAutoTick()).queued).toBe(0);
    expect((await row(id))!.status).toBe('piszkozat');
    // kézi „Elküldöm” továbbra is működik
    await sendDevOutreach(id, (await row(id))!.version, userId);
    expect((await row(id))!.status).toBe('sorban');

    const g2 = await scoutGame('Quiet Peak', 'hi@quietpeak.example');
    const id2 = await draft(g2);
    await stopDevAuto(id2, userId);
    expect((await auto(id2))!.auto_send_at).toBeNull();
    await expect(stopDevAuto(id2, userId)).rejects.toThrow(/már nem megy ki magától/);

    const g3 = await scoutGame('Loud Peak', 'hi@loudpeak.example');
    const id3 = await draft(g3);
    await notInterestedDev(id3, userId);
    await makeDue(id3);
    expect((await devOutreachAutoTick()).queued).toBe(0);
    expect((await row(id3))!.status).toBe('elvetve');
  });

  it('kézzel megadott / ellenőrizetlen címre nem megy magától; cím nélkül sem', async () => {
    const g2 = await scoutGame('Quiet Peak', null);
    const { id } = await requestDevOutreach(g2, userId);
    await ingestDevOutreach([{ requestId: id, ...GOOD, contact: null, skip: false, reason: '' }], keyId);
    expect((await row(id))!.status).toBe('nincs_cim');
    expect((await auto(id))!.auto_send_at).toBeNull();
    await updateDevOutreach(id, (await row(id))!.version, { toEmail: 'hand@quietpeak.example' }, userId);
    expect((await auto(id))!.auto_send_at).toBeNull();
    // ha valahogy mégis határidőt kapna egy kézi címes piszkozat, a tick akkor sem küldi
    await q(`UPDATE dev_outreach SET auto_send_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    expect(await devOutreachAutoTick()).toMatchObject({ queued: 0, skipped: 1 });
    expect((await auto(id))!.note).toMatch(/nem igazolt forrásból/);
  });

  it('közben megváltozott → nem megy: leiratkozott cím, már nem „Érdekel”, levelezés indult; értesítés az adminnak', async () => {
    const id = await draft();
    await addOptout('biz@novaforge.example', 'teszt', userId);
    await makeDue(id);
    expect(await devOutreachAutoTick()).toMatchObject({ queued: 0, skipped: 1 });
    expect((await row(id))!.status).toBe('piszkozat');
    expect((await auto(id))!.note).toMatch(/Nem ment ki magától/);
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Fejlesztő-megkeresés nem ment ki magától'`)).toBeTruthy();

    const g2 = await scoutGame('Quiet Peak', 'hi@quietpeak.example');
    const id2 = await draft(g2);
    await decideScout(g2, 'nem_erdekel', userId);                       // a felderítésben „Nem érdekel” → a megkeresés rögtön lezárul
    await makeDue(id2);
    expect((await devOutreachAutoTick()).queued).toBe(0);
    expect((await row(id2))!.status).toBe('elvetve');
    // ha a jelölés közvetlenül változna (a piszkozat megmarad), a tick akkor sem küldi
    const g3 = await scoutGame('Loud Peak', 'hi@loudpeak.example');
    const id3 = await draft(g3);
    await q(`UPDATE games SET scout_decision = NULL WHERE id = $1`, [g3]);
    await makeDue(id3);
    expect(await devOutreachAutoTick()).toMatchObject({ queued: 0, skipped: 1 });
    expect((await auto(id3))!.note).toMatch(/Érdekel/);
    // levelezés indult a játékkal
    const g4 = await scoutGame('Mild Peak', 'hi@mildpeak.example');
    const id4 = await draft(g4);
    await q(`INSERT INTO mail_threads (provider, provider_thread_id, subject, game_id) VALUES ('demo', 't-mild', 'Mild Peak', $1)`, [g4]);
    await makeDue(id4);
    expect(await devOutreachAutoTick()).toMatchObject({ queued: 0, skipped: 1 });
    expect((await auto(id4))!.note).toMatch(/levelezés/);
  });

  it('vészleállítás (Levélküldés) és kikapcsolás: nem megy; csak 1–25 közötti napi határ', async () => {
    const id = await draft();
    await makeDue(id);
    await setStop('email', true, { id: userId, role: 'admin' }, 'teszt');
    expect(await devOutreachAutoTick()).toEqual({ queued: 0, skipped: 0, capped: 0 });
    await setStop('email', false, { id: userId, role: 'admin' }, 'teszt');
    await setDevAuto({ enabled: false }, userId);
    expect((await auto(id))!.auto_send_at).toBeNull();
    expect((await devOutreachAutoTick()).queued).toBe(0);
    await expect(setDevAuto({ dailyMax: 26 }, userId)).rejects.toThrow(/1 és 25/);
    await setDevAuto({ enabled: true }, userId);
    // újrabekapcsolás után a régi piszkozat nem kap magától határidőt (csak az új levelek)
    expect((await auto(id))!.auto_send_at).toBeNull();
  });

  it('napi automatikus határ: a határ fölötti holnap megy (a határidő marad)', async () => {
    await setDevAuto({ dailyMax: 1 }, userId);
    const id = await draft();
    const g2 = await scoutGame('Quiet Peak', 'hi@quietpeak.example');
    const id2 = await draft(g2);
    await makeDue(id); await makeDue(id2);
    expect(await devOutreachAutoTick()).toEqual({ queued: 1, skipped: 0, capped: 1 });
    const statuses = [(await row(id))!.status, (await row(id2))!.status].sort();
    expect(statuses).toEqual(['piszkozat', 'sorban']);
    const waiting = (await row(id))!.status === 'piszkozat' ? id : id2;
    expect((await auto(waiting))!.auto_send_at).not.toBeNull();
  });
});
