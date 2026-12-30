import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { activateCategory, autoBlockNow, autoSendTick, setThresholds } from '@/lib/autonomy';
import { commits, moneyOfferBeyondDeferral } from '@/lib/draft-tags';
import { pendingForChat } from '@/lib/ingest';
import { resetSendAsCache } from '@/lib/send';
import { earlierReply } from './_earlier-reply';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';
import { scoreSeedPitches } from './_scored-pitches';

/** Dani 2026-12-30: az első levél buildet kér vagy megköszöni (pénz / szerződés szóba kerülhet), a későbbi rutin válasz is magától megy; ígéret, összeg, aláírandó irat, teszt után ember dönt. */
type U = { id: string; role: 'admin' };
let dani: U, t: { id: string; draft: string; game_id: string | null; mid: string };
const HI = 'Hi Mira,\n\n', BYE = '\n\nBest regards,\nThe Arctavia Team\narctavia.games';
const ASK = `${HI}Thank you for the update and the notes on the harbor area. Please send the Steam key to info@arctavia.games once it is approved. Our team will test the build and we will get back to you.${BYE}`;
const set = async (cat: string, body = ASK) => { await q(`UPDATE drafts SET auto_category = $2, body = $3, tags = '{}', risk_flags = '{}', updated_at = now() - interval '1 hour' WHERE id = $1`, [t.draft, cat, body]); return autoBlockNow(t.draft); };
const inbound = (s: string) => q(`UPDATE mail_messages SET body_text = $2, attachments = '[]' WHERE id = $1`, [t.mid, s]);
const wroteBefore = () => earlierReply(t.id);

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false); await seed(false); resetSendAsCache(); await scoreSeedPitches();
  dani = (await q1<U>(`SELECT id, role FROM users WHERE email = 'dani@arctavia.games'`))!;
  await setThresholds({ minCases: 20, minAcceptPct: 90, samplePct: 10, dailyLimit: 10, graceMinutes: 10 }, dani);
  t = (await q1(`SELECT t.id, d.id AS draft, t.game_id, t.last_inbound_id AS mid FROM mail_threads t JOIN drafts d ON d.thread_id = t.id AND d.status = 'aktiv' WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
  await activateCategory('folytatas', dani); await activateCategory('koszono', dani);
});
afterAll(closePool);

it('ígéret felismerése: vállalás, hívás, határidő igen; tagadás és rutin mondat nem', () => {
  for (const s of ['We would be happy to publish your game.', 'Let’s schedule a call next week.', 'We will get back to you within 3 days.', 'We agree to your proposal.', 'We will fund the prototype.', 'Can we set up a short call?'])
    expect(commits(s), s).toBe(true);
  for (const s of ["We can't commit to a partnership yet.", 'We will get back to you after our evaluation.', 'We will be happy to take a look.', 'We are a publisher, so our involvement would be through a publishing partnership.',
    'We will decide about a call once we have reviewed the materials.', 'Our team will test the build.', 'We cannot confirm an option yet.'])
    expect(commits(s), s).toBe(false);
});

it('a pénzt halasztó vagy nemet mondó mondat nem ajánlat; összeg, igen és feltétel igen', () => {
  for (const s of ['At this stage we do not take on funding or setup costs.', 'Funding can only be discussed after we have evaluated the project.', 'We can look at the budget after our evaluation.'])
    expect(moneyOfferBeyondDeferral(s), s).toBe(false);
  for (const s of ['We can cover the setup costs.', 'We do not take on more than $5,000.', 'We would fund the prototype after the evaluation, not before.', 'Our revenue share is standard.', 'We cannot offer 50% funding.'])
    expect(moneyOfferBeyondDeferral(s), s).toBe(true);
});

describe('Első levelünk', () => {
  it('pénz- és szerződésszó a bejövőben nem állítja meg a semleges választ; aláírandó irat, ígéret és összeg igen', async () => {
    await inbound('We are looking for $50,000 in funding and an exclusive publishing agreement. Here is our game.');
    expect(await set('koszono')).toEqual([]);
    expect(await set('koszono', ASK.replace('Our team', 'We would be happy to publish it. Our team'))).toContain('jogi');
    expect(await set('koszono', ASK.replace('Our team', 'We can offer $5,000. Our team'))).toContain('penzugy');
    await inbound('Please sign our NDA first, then we send the build.');
    expect(await set('koszono')).toEqual(['jogi']);
  });
  it('második levélnél a szerződés a bejövőben már ember elé kerül', async () => {
    await wroteBefore();
    await inbound('We would like an exclusive publishing agreement.');
    expect(await set('koszono')).toEqual(['jogi']);
    expect(await set('folytatas')).toEqual(['jogi']);
  });
});

describe('Folytatás', () => {
  it('rutin második válasz magától kimegy, emlékeztető nem készül rá', async () => {
    await wroteBefore();
    await inbound('I uploaded the build and requested the Steam keys. Would a small prototype be enough, or do you need the full build? Our budget is $20,000.');
    expect(await set('folytatas')).toEqual([]);
    expect((await autoSendTick()).sent).toBe(1);
    const { createFollowUps } = await import('@/lib/followup');
    await createFollowUps(new Date(Date.now() + 10 * 864e5));
    expect(await q(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).toHaveLength(0);
  });
  it('ember dönt: első levélnél, ígéretnél, összegnél, „Kell” döntésnél', async () => {
    await inbound('Here is an update.');
    expect(await set('folytatas')).toEqual(['folytatas_feltetel']);
    await wroteBefore();
    expect(await set('folytatas')).toEqual([]);
    expect(await set('folytatas', ASK.replace('Our team', 'Can we schedule a call? Our team'))).toEqual(['folytatas_feltetel']);
    expect(await set('folytatas', ASK.replace('Our team', 'The budget could be $10,000. Our team'))).toContain('penzugy');
    await q(`INSERT INTO publisher_decisions (thread_id, decision, gate_status, created_by) VALUES ($1, 'kell', 'nyitott', $2)`, [t.id, dani.id]);
    expect(await set('folytatas')).toContain('folytatas_feltetel');
  });
  it('a Claude megkapja a témát és az új utasítást', async () => {
    const p = JSON.stringify(await pendingForChat());
    expect(p).toContain('folytatas'); expect(p).toContain('ELSŐ VÁLASZ játékbeküldésre');
  });
});

it('élesítéskor csak akkor indul magától, ha a köszönő témát egy aktív admin már élesben bekapcsolta', async () => {
  const sql = (await import('fs')).readFileSync('db/migrations/148_auto_folytatas.sql', 'utf8');
  const mode = async () => (await q1<{ mode: string }>(`SELECT mode FROM autonomy_categories WHERE key = 'folytatas'`))!.mode;
  await q(`UPDATE autonomy_categories SET mode = 'jovahagyas', dry_run = true WHERE key = 'folytatas'`);
  await q(`UPDATE autonomy_categories SET dry_run = true WHERE key = 'koszono'`);
  await pool().query(sql); expect(await mode()).toBe('jovahagyas');
  await q(`UPDATE autonomy_categories SET dry_run = false WHERE key = 'koszono'`);
  await pool().query(sql); expect(await mode()).toBe('auto');
});
