import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator } from '@/lib/creators';
import { createDeal, dealsForCreator, updateDeal } from '@/lib/creators/deals';
import { dealLate, slugify, utmLink } from '@/lib/creators/deals-shared';
import { mergeCreators } from '@/lib/creators/merge';
import { createGame } from '@/lib/games';
import { setBudget } from '@/lib/marketing-budget';
import { apiDenied } from '@/lib/permissions';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Fizetett creator-együttműködések naplója (V1.8 11. + 20.): költség a marketingbüdzsébe, hirdetésjelölés, UTM, állapot, teljesítés. */
describe('tiszta függvények', () => {
  it('UTM-link: a bolti linkből, meglévő paraméter és # megmarad, ékezet nélkül; érvénytelen alapnál null', () => {
    expect(utmLink('https://store.steampowered.com/app/123/Rocket/?l=hu#about', { source: 'YouTube', campaign: 'Rocket VR', content: 'Kovács Ádám' }))
      .toBe('https://store.steampowered.com/app/123/Rocket/?l=hu&utm_source=youtube&utm_medium=creator&utm_campaign=rocket-vr&utm_content=kovacs-adam#about');
    expect(utmLink('https://x.example/?utm_source=old', { source: 'tiktok', campaign: 'A' })).toBe('https://x.example/?utm_source=tiktok&utm_medium=creator&utm_campaign=a');
    expect(utmLink('', { source: 'a', campaign: 'b' })).toBeNull();
    expect(utmLink('javascript:alert(1)', { source: 'a', campaign: 'b' })).toBeNull();
    expect(slugify('  Ünnep  ŐSZ!! ')).toBe('unnep-osz');
  });
  it('késik: lejárt határidő, nyitott állapotban; teljesítettnél / határidő nélkül nem', () => {
    expect(dealLate({ status: 'megallapodva', due_date: '2026-12-18' }, '2026-12-19')).toBe(true);
    expect(dealLate({ status: 'egyeztetes', due_date: '2026-12-19' }, '2026-12-19')).toBe(false);
    expect(dealLate({ status: 'teljesitve', due_date: '2026-12-01' }, '2026-12-19')).toBe(false);
    expect(dealLate({ status: 'megallapodva', due_date: null }, '2026-12-19')).toBe(false);
  });
});

describe('adatbázis', () => {
  let admin = { id: '', role: 'admin' }, team = { id: '', role: 'csapattag' };
  let game = '', creator = '';
  const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e as { code?: string; message: string }; } };
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
    admin = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`))!.id, role: 'admin' };
    team = { id: (await q1<{ id: string }>(`SELECT id FROM users WHERE role = 'csapattag' LIMIT 1`))!.id, role: 'csapattag' };
    game = await createGame({ name: 'Rocket VR', origin: 'kezi' });
    await q(`INSERT INTO game_links (game_id, kind, url, norm_url, source_type) VALUES ($1, 'steam', 'https://store.steampowered.com/app/9/Rocket/', 'store.steampowered.com/app/9/rocket', 'kezi')`, [game]);
    creator = (await addCreator({ url: 'https://www.youtube.com/@questqueen', name: 'Quest Queen', followers: 1000 }, admin.id)).id;
  });
  afterAll(closePool);

  it('rögzítés: UTM-link magától; a költség tervezett tétel a határidő hónapjában; keret nélkül a csapattagé jóváhagyásra vár, az adminé megáll', async () => {
    const r = await createDeal(creator, { gameId: game, platform: 'YouTube', deliverable: '1 hosszú videó', dueDate: '2027-01-20', cost: { amount: 150_000, currency: 'HUF' } }, team);
    expect(r.trackingUrl).toBe('https://store.steampowered.com/app/9/Rocket/?utm_source=youtube&utm_medium=creator&utm_campaign=rocket-vr&utm_content=quest-queen');
    expect(r.costApproval).toBe('var');
    const e = await q1<{ month: string; status: string; partner: string; campaign: string; approval: string }>(`SELECT to_char(month, 'YYYY-MM-DD') AS month, status, partner, campaign, approval FROM marketing_entries`);
    expect(e).toEqual({ month: '2027-01-01', status: 'tervezett', partner: 'Quest Queen', campaign: 'Creator: Quest Queen', approval: 'var' });
    // admin keret nélkül: megáll (nem kerül be se a tétel, se az együttműködés)
    expect((await err(createDeal(creator, { gameId: game, platform: 'TikTok', deliverable: '3 rövid videó', dueDate: '2027-01-05', cost: { amount: 10, currency: 'HUF' } }, admin)))?.code).toBe('OVER_BUDGET');
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creator_deals`))!.n).toBe(1);
    // kereten belül: rendben, saját affiliate-link marad
    await setBudget(game, '2027-02', 100_000, '', admin);
    const ok = await createDeal(creator, { gameId: game, platform: 'Twitch', deliverable: '1 stream', dueDate: '2027-02-10', trackingUrl: 'https://aff.example/qq', cost: { amount: 90_000, currency: 'HUF' } }, admin);
    expect(ok.trackingUrl).toBe('https://aff.example/qq');
    expect(ok.costApproval).toBe('nem');
    expect(ok.warnings.join(' ')).toMatch(/90%/);
  });

  it('teljesítés: csak megállapodás után, megjelent linkkel és ellenőrzött hirdetésjelöléssel; lezárt nem nyílik újra', async () => {
    const { id } = await createDeal(creator, { gameId: game, platform: 'YouTube', deliverable: '1 videó' }, admin);
    expect((await err(updateDeal(creator, id, { action: 'teljesitve', contentUrl: 'https://youtu.be/x', disclosureOk: true }, admin)))?.code).toBe('STATE');
    await updateDeal(creator, id, { action: 'status', status: 'megallapodva' }, team);
    expect((await err(updateDeal(creator, id, { action: 'teljesitve', contentUrl: 'https://youtu.be/x', disclosureOk: false }, admin)))?.code).toBe('DISCLOSURE');
    expect((await err(updateDeal(creator, id, { action: 'teljesitve', contentUrl: 'nem-link', disclosureOk: true }, admin)))?.code).toBe('CONTENT');
    await updateDeal(creator, id, { action: 'teljesitve', contentUrl: 'https://youtu.be/x', disclosureOk: true }, team);
    const [d] = await dealsForCreator(creator, admin);
    expect(d).toMatchObject({ status: 'teljesitve', content_url: 'https://youtu.be/x', late: false, cost: null });
    expect(d.disclosure_checked_at).not.toBeNull();
    expect((await err(updateDeal(creator, id, { action: 'status', status: 'elmaradt' }, admin)))?.code).toBe('STATE');
    // az adatbázis is védi: hirdetésjelölés-ellenőrzés nélkül nem lehet teljesített
    await expect(q(`UPDATE creator_deals SET disclosure_checked_at = NULL WHERE id = $1`, [id])).rejects.toThrow(/creator_deals_done_check/);
    const log = await q<{ action: string }>(`SELECT action FROM audit_log WHERE action LIKE 'creator_deal%' ORDER BY at, id`);
    expect(log.map((x) => x.action)).toEqual(['creator_deal_created', 'creator_deal_status', 'creator_deal_delivered']);
  });

  it('utólagos költség egyszer; elmaradtnál figyelmeztet, hogy a büdzsétételt kézzel kell visszavonni', async () => {
    await setBudget(game, '2027-03', 500_000, '', admin);
    const { id } = await createDeal(creator, { gameId: game, platform: 'YouTube', deliverable: '1 videó', dueDate: '2027-03-15' }, admin);
    await updateDeal(creator, id, { action: 'koltseg', cost: { amount: 100, currency: 'EUR', fxRateToHuf: 400, fxDate: '2027-03-01' } }, team);
    expect((await dealsForCreator(creator, admin))[0].cost).toMatchObject({ amount: 100, currency: 'EUR', amount_huf: 40_000, status: 'tervezett' });
    expect((await err(updateDeal(creator, id, { action: 'koltseg', cost: { amount: 1, currency: 'HUF' } }, admin)))?.code).toBe('HAS_COST');
    const w = await updateDeal(creator, id, { action: 'status', status: 'elmaradt' }, admin);
    expect(w.warnings.join(' ')).toMatch(/vond vissza/);
    expect((await q1<{ cancelled_at: string | null }>(`SELECT cancelled_at FROM marketing_entries`))!.cancelled_at).toBeNull();
  });

  it('jogosultság: Közreműködő / Olvasó nem látja és nem rögzíti (költség); összevonáskor a megtartott creatorhoz kerül', async () => {
    const helper = { id: admin.id, role: 'kozremukodo' };
    expect((await err(dealsForCreator(creator, helper)))?.code).toBe('FORBIDDEN');
    expect((await err(createDeal(creator, { gameId: game, platform: 'YouTube', deliverable: '1 videó' }, helper)))?.code).toBe('FORBIDDEN');
    expect(apiDenied({ role: 'kozremukodo' } as never, 'GET', `/api/creators/${creator}/deals`)).toMatch(/Admin és Csapattag/);
    expect(apiDenied({ role: 'olvaso', tabs: ['kreatorok'] } as never, 'GET', `/api/creators/${creator}/deals`)).toMatch(/Admin és Csapattag/);
    expect(apiDenied({ role: 'csapattag' } as never, 'POST', `/api/creators/${creator}/deals`)).toBeNull();
    const other = (await addCreator({ url: 'https://www.tiktok.com/@qq', name: 'QQ' }, admin.id)).id;
    await createDeal(other, { gameId: game, platform: 'TikTok', deliverable: '1 rövid videó' }, admin);
    await mergeCreators(creator, other, 'ugyanaz a személy', admin.id);
    expect((await dealsForCreator(creator, admin)).map((d) => d.platform)).toEqual(['TikTok']);
  });
});
