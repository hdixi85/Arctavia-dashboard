import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { setAIProviderForTests } from '@/lib/ai';
import { AnthropicAI, setAnthropicFetchForTests } from '@/lib/ai/anthropic';
import { syncInbox, threadAction } from '@/lib/inbox';
import { clearDealFlag, quoteFound, trackThread, undoTracking } from '@/lib/tracking';
import { dismissTopic, TOPIC_KEY_SQL } from '@/lib/topics';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
let n = 0;
async function mail(th: string, dir: 'in' | 'out', from: string, name: string, subject: string, body: string) {
  const id = `tr-${Date.now()}-${n++}`;
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ($1,$2,$3,$4,$5,$6,'{}',$7,$8,'[]',$9, now() + ($10 || ' seconds')::interval)`,
  [id, th, dir, from, name, dir === 'in' ? '{info@arctavia.games}' : `{${from === 'info@arctavia.games' ? 'partner@studio.example' : 'info@arctavia.games'}}`, subject, body, JSON.stringify({ 'Message-ID': `<${id}@demo.example>` }), String(n)]);
  await syncInbox();
}
const threadId = async (subjectLike: string) => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE $1 ORDER BY created_at LIMIT 1`, [subjectLike]))!.id;
const project = async (name: string) => (await q1<Record<string, unknown> & { id: string }>(`SELECT * FROM projects WHERE name = $1`, [name]))!;

// Hamis Anthropic-válasz a követéshez
type TrackOut = Record<string, unknown>;
const base = (o: Partial<TrackOut> = {}): TrackOut => ({
  ourStance: 'semleges', ourStanceQuote: '', partnerStance: 'semleges', partnerStanceQuote: '', deal: 'rendben', dealIssue: '', dealQuote: '', question: '',
  update: { ball: null, nextStep: null, nextStepOwner: null, nextStepDue: null, externalDecider: null },
  info: { gameName: '', partner: '', genre: '', platforms: [], businessModel: null, description: '' }, summary: 'Teszt.', ...o,
});
function mockTrack(out: TrackOut) {
  process.env.ANTHROPIC_API_KEY = 'teszt';
  setAIProviderForTests(new AnthropicAI('teszt'));
  setAnthropicFetchForTests((async () => new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 10 }, content: [{ type: 'text', text: JSON.stringify(out) }] }), { status: 200 })) as unknown as typeof fetch);
}

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterEach(() => { setAIProviderForTests(null); setAnthropicFetchForTests(null); delete process.env.ANTHROPIC_API_KEY; });
afterAll(closePool);

describe('idézet-ellenőrzés', () => {
  it('szóközöktől és idézőjel-típustól függetlenül, de csak szó szerinti egyezés', () => {
    expect(quoteFound('We’ll pass on this one.', ["Hi,\n\nThanks for the build. We'll   pass on this one. Best"])).toBe(true);
    expect(quoteFound('We will pass on this one.', ["We'll pass on this one."])).toBe(false);
    expect(quoteFound('ok', ['ok'])).toBe(false);                  // túl rövid idézetre nem lépünk
  });
});

describe('AI-projektkövetés', () => {
  it('kapcsolt projekt: a partner új levele után a labda automatikusan nálunk, idővonalon visszavonható', async () => {
    const before = await project('Hollow Keep VR');
    expect(before.ball).toBe('naluk');
    await mail('t-hollow', 'in', 'sam@emberforge.example', 'Sam Ortiz', 'Re: Hollow Keep VR – Quest performance notes', 'Could you confirm the release date by Friday?');
    const after = await project('Hollow Keep VR');
    expect(after.ball).toBe('nalunk');
    const ev = await q1<{ id: number; data: { auto: boolean; before: { ball: string } } }>(`SELECT id, data FROM project_events WHERE project_id = $1 AND text LIKE 'AI-követés%' ORDER BY id DESC LIMIT 1`, [after.id]);
    expect(ev!.data.auto).toBe(true);
    expect(ev!.data.before.ball).toBe('naluk');
    expect((await undoTracking(after.id, ev!.id, userId)).reverted).toContain('ball');
    expect((await project('Hollow Keep VR')).ball).toBe('naluk');
    expect((await undoTracking(after.id, ev!.id, userId)).reverted).toEqual([]);   // kétszer nem vonható vissza
    // ugyanarra a levélre nem fut újra
    expect((await trackThread(await threadId('Hollow Keep VR%'))).tracked).toBe(false);
  });

  it('ha mi utasítjuk el (szó szerinti idézettel): Asztalon-projekt Elvetett, értesítéssel', async () => {
    const lantern = await project('Lantern Drift');
    await mail('t-ld-x', 'in', 'mira@brightmoth.example', 'Mira', 'Lantern Drift – next steps', 'Here is our updated deck. What do you think?');
    const th = await threadId('Lantern Drift – next steps%');
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [th, lantern.id]);
    // a mi válaszunk beérkezésekor (szinkron) fut a követés – itt a hamis Anthropic-válasszal
    mockTrack(base({ ourStance: 'elutasitjuk', ourStanceQuote: 'After careful review we will pass on this one, it is not a fit for our slate.' }));
    await mail('t-ld-x', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Lantern Drift – next steps', 'Hi Mira,\n\nThank you for the deck. After careful review we will pass on this one, it is not a fit for our slate.\n\nBest regards,\nThe Arctavia Team');
    expect(await q1(`SELECT 1 FROM project_events WHERE project_id = $1 AND text LIKE 'AI-követés: Elvetett%'`, [lantern.id])).toBeTruthy();
    expect((await project('Lantern Drift')).status).toBe('elvetett');
    expect(await q1(`SELECT 1 FROM notifications WHERE title LIKE 'Lantern Drift:%'`)).toBeTruthy();
  });

  it('kitalált (a levelekben nem szereplő) idézetre nem zár le semmit', async () => {
    const hk = await project('Hollow Keep VR');
    mockTrack(base({ partnerStance: 'lemondott', partnerStanceQuote: 'We decided to go with another publisher.' }));
    await trackThread(await threadId('Hollow Keep VR%'), { force: true });
    expect((await project('Hollow Keep VR')).status).toBe('aktiv');
    expect(hk.status).toBe('aktiv');
  });

  it('romló deal: jelzés a projekten + AI-kérdés a döntések között; „Kezeltük” törli', async () => {
    await mail('t-hollow', 'in', 'sam@emberforge.example', 'Sam Ortiz', 'Re: Hollow Keep VR – Quest performance notes', 'Budget update: we can only offer a 15% revenue share instead of 30%.');
    mockTrack(base({ deal: 'romlik', dealIssue: 'A partner 30% helyett 15% revenue share-t ajánl.', dealQuote: 'we can only offer a 15% revenue share instead of 30%.', question: 'Elfogadjuk a 15%-ot a korábbi 30% helyett?' }));
    await q(`UPDATE projects SET deal_label = 'régi címke', deal_checked_at = now() WHERE name = 'Hollow Keep VR'`);   // egy korábbi Claude-ellenőrzés nyoma
    const o = await trackThread(await threadId('Hollow Keep VR%'), { force: true });
    expect(o.dealFlagged).toBe(true);
    const p = await project('Hollow Keep VR');
    expect(p.deal_health).toBe('romlik');
    expect(await q1(`SELECT deal_label, deal_checked_at FROM projects WHERE id = $1`, [p.id])).toEqual({ deal_label: '', deal_checked_at: null });   // új jelzés → újra ellenőrizendő
    expect(p.status).toBe('aktiv');                                 // tárgyalás közben nem zárjuk le magától
    expect(p.ball).toBe('nalunk');
    expect(await q1(`SELECT 1 FROM project_decisions WHERE project_id = $1 AND source = 'ai' AND title LIKE 'Elfogadjuk a 15%%'`, [p.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM notifications WHERE title LIKE '⚠ Romló deal%'`)).toBeTruthy();
    await q(`UPDATE projects SET deal_label = 'kisebb részesedés', deal_checked_at = now() WHERE id = $1`, [p.id]);
    await clearDealFlag(p.id, userId);
    expect((await project('Hollow Keep VR')).deal_health).toBe('rendben');
    expect(await q1(`SELECT deal_label, deal_checked_at FROM projects WHERE id = $1`, [p.id])).toEqual({ deal_label: '', deal_checked_at: null });
  });

  it('üres projektadatokat kitölt, a kitöltötteket nem írja felül', async () => {
    const hk = await project('Hollow Keep VR');
    await q(`UPDATE projects SET genre = '', platforms = '{}', partner = 'Ember Forge', description = 'Kézi leírás' WHERE id = $1`, [hk.id]);
    mockTrack(base({ info: { gameName: 'Hollow Keep VR', partner: 'Valami Más Kft.', genre: 'akció-kaland', platforms: ['Meta Quest', 'PC VR'], businessModel: 'premium', description: 'AI leírás' } }));
    await trackThread(await threadId('Hollow Keep VR%'), { force: true });
    const p = await project('Hollow Keep VR');
    expect(p.genre).toBe('akció-kaland');
    expect(p.platforms).toEqual(['Meta Quest', 'PC VR']);
    expect(p.partner).toBe('Ember Forge');
    expect(p.description).toBe('Kézi leírás');
  });

  it('érdeklődő válaszunk egy kapcsolatlan pitchre: új Asztalon-projekt, a szál kapcsolva, piacelemzés sorban', async () => {
    await mail('t-new-pitch', 'in', 'ana@frostbyte.example', 'Ana', 'Pitch: Glacier Run (Quest)', 'Hi! We are developing Glacier Run, a VR endless runner for Meta Quest. Interested in publishing support?');
    mockTrack(base({ ourStance: 'erdeklodunk', ourStanceQuote: 'Could you send us the build and your deck?', update: { ball: 'naluk', nextStep: 'A partner küldi a buildet és a decket.', nextStepOwner: 'Ana', nextStepDue: null, externalDecider: null },
      info: { gameName: 'Glacier Run', partner: 'Frostbyte', genre: 'endless runner', platforms: ['Meta Quest'], businessModel: 'premium', description: 'VR endless runner Questre.' } }));
    await mail('t-new-pitch', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Pitch: Glacier Run (Quest)', 'Hi Ana,\n\nThanks, this looks interesting. Could you send us the build and your deck?\n\nBest regards,\nThe Arctavia Team');
    const th = await threadId('Pitch: Glacier Run%');
    const p = await project('Glacier Run');
    expect(p).toMatchObject({ kind: 'asztalon', auto_created: true, genre: 'endless runner', partner: 'Frostbyte', ball: 'naluk' });
    expect(p.partner_domains).toEqual(['frostbyte.example']);
    expect((await q1<{ project_id: string }>(`SELECT project_id FROM mail_threads WHERE id = $1`, [th]))!.project_id).toBe(p.id);
    expect(await q1(`SELECT 1 FROM market_analyses WHERE project_id = $1 AND status = 'varakozik'`, [p.id])).toBeTruthy();
    expect(await q1(`SELECT 1 FROM notifications WHERE title = 'Új lehetőség az Asztalon: Glacier Run'`)).toBeTruthy();
  });

  it('gmailes feladónál az új projekt partner domain nélkül jön létre (különben minden gmailes levél ide kerülne)', async () => {
    await mail('t-gm', 'in', 'solo.dev@gmail.com', 'Solo', 'Pitch: Ice Drift (Quest)', 'Hi! My VR game Ice Drift is out on Quest. Interested in publishing support?');
    mockTrack(base({ ourStance: 'erdeklodunk', ourStanceQuote: 'Could you send us the build?', update: { ball: 'naluk', nextStep: 'Build.', nextStepOwner: null, nextStepDue: null, externalDecider: null },
      info: { gameName: 'Ice Drift', partner: '', genre: 'arcade', platforms: ['Meta Quest'], businessModel: 'premium', description: 'VR' } }));
    await mail('t-gm', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Pitch: Ice Drift (Quest)', 'Hi,\n\nThanks! Could you send us the build?\n\nBest regards,\nThe Arctavia Team');
    const p = await project('Ice Drift');
    expect(p.auto_created).toBe(true);
    expect(p.partner_domains).toEqual([]);
  });

  it('elrejtett téma: a későbbi érdeklődő válaszunkból sem lesz magától projekt', async () => {
    await mail('t-dis', 'in', 'eva@duneworks.example', 'Eva', 'Pitch: Dune Drift (Quest)', 'Hi! We are developing Dune Drift, a VR racer for Meta Quest. Interested in publishing support?');
    const key = (await q1<{ key: string }>(`SELECT ${TOPIC_KEY_SQL} AS key FROM mail_threads t WHERE t.id = $1`, [await threadId('Pitch: Dune Drift%')]))!.key;
    await dismissTopic(key, userId);
    mockTrack(base({ ourStance: 'erdeklodunk', ourStanceQuote: 'Could you send us the build?', info: { gameName: 'Dune Drift', partner: '', genre: 'racing', platforms: ['Meta Quest'], businessModel: 'premium', description: 'VR' } }));
    await mail('t-dis', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Pitch: Dune Drift (Quest)', 'Hi Eva,\n\nThanks! Could you send us the build?\n\nBest regards,\nThe Arctavia Team');
    expect(await q1(`SELECT 1 FROM projects WHERE name = 'Dune Drift'`)).toBeNull();
  });

  it('érdeklődés nélkül (vagy elutasított témánál) nem hoz létre projektet', async () => {
    await mail('t-np2', 'in', 'bo@tools.example', 'Bo', 'Our analytics tool', 'Want a demo of our analytics SaaS?');
    mockTrack(base({ ourStance: 'erdeklodunk', ourStanceQuote: 'Could you send us the build?' }));   // nem szerepel a levelünkben
    await mail('t-np2', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Our analytics tool', 'Hi Bo, thanks, we are fine for now.');
    expect(await q1(`SELECT 1 FROM projects WHERE auto_created`)).toBeNull();
  });

  it('„Nincs válasz” a projekt egyetlen nyitott szálán: a projekt Elvetett; ha van másik nyitott szál, nem', async () => {
    const lantern = await project('Lantern Drift');
    const th = await threadId('Publishing pitch: Lantern Drift%');
    await q(`UPDATE mail_threads SET project_id = $2, state = 'valaszra_var' WHERE id = $1`, [th, lantern.id]);
    await mail('t-ld-2', 'in', 'mira@brightmoth.example', 'Mira', 'Lantern Drift – build 2', 'New build attached, any feedback?');
    const th2 = await threadId('Lantern Drift – build 2%');
    await q(`UPDATE mail_threads SET project_id = $2, state = 'valaszra_var' WHERE id = $1`, [th2, lantern.id]);
    expect((await threadAction(th, { type: 'nem_igenyel' }, userId)).closedProject).toBeNull();
    expect((await project('Lantern Drift')).status).toBe('aktiv');
    expect((await threadAction(th2, { type: 'nem_igenyel' }, userId)).closedProject).toBe(lantern.id);
    expect((await project('Lantern Drift')).status).toBe('elvetett');
  });
});

describe('régi levelek', () => {
  it('egyszeri pótlás: régi, érdeklődő válaszunkból Asztalon-projekt lesz; csak egyszer fut', async () => {
    await mail('t-old', 'in', 'kai@oldstudio.example', 'Kai', 'Pitch: Moss Harbor', 'Hi, our cozy VR fishing game Moss Harbor is on Steam. Interested?');
    await mail('t-old', 'out', 'info@arctavia.games', 'Arctavia', 'Re: Pitch: Moss Harbor', 'Hi Kai, thanks! Could you send us the build and a short deck?');
    // a telepítés előtti állapot szimulálása: a demó-követés már lefutott a szinkronnál → visszaállítjuk „régi” levélre
    await q(`DELETE FROM market_analyses`); await q(`UPDATE mail_threads SET project_id = NULL`); await q(`DELETE FROM projects WHERE auto_created`);
    const r = await (await import('@/lib/tracking')).trackingBackfillV1();
    expect(r!.created).toBe(1);
    const p = await project('Moss Harbor');
    expect(p.auto_created).toBe(true);
    expect(await q1(`SELECT 1 FROM market_analyses WHERE project_id = $1`, [p.id])).toBeTruthy();
    expect(await (await import('@/lib/tracking')).trackingBackfillV1()).toBeNull();
  });

  it('egyszeri újrasorolás (v5): a régi, csak köszönő levélhez készült tervezet eltűnik', async () => {
    await mail('t-thx', 'in', 'zoe@partner.example', 'Zoe', 'Assets received', 'Thanks, got it!');
    const id = await threadId('Assets received%');
    // régi állapot: válaszra várt, tervezettel
    await q(`UPDATE mail_threads SET state = 'valaszra_var', state_overridden = false WHERE id = $1`, [id]);
    await q(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, source)
             SELECT $1, last_message_id, 'en', '', 'Re: Assets received', 'Hi Zoe, thanks!', '{zoe@partner.example}', 'ai' FROM mail_threads WHERE id = $1`, [id]);
    const r = await (await import('@/lib/maintenance')).retriageV5();
    expect(r!.closed).toBeGreaterThanOrEqual(1);
    expect((await q1<{ state: string }>(`SELECT state FROM mail_threads WHERE id = $1`, [id]))!.state).toBe('nem_igenyel');
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [id])).toBeNull();
  });
});
