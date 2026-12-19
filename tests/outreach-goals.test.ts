import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addCreator } from '@/lib/creators';
import { linkThreadsPending } from '@/lib/games';
import { approveOutreach, createOutreachDrafts, listTemplates, outreachSkipReason, restoreTemplateVersion, saveTemplate, templateVersions } from '@/lib/outreach';
import { GOAL_LABEL, GOALS } from '@/lib/outreach-goals';
import { embargoText, renderTemplate } from '@/lib/outreach-template';
import { incompleteParts } from '@/lib/placeholders';
import { PRICE } from '@/lib/outreach';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** V1.8 11. sablonkönyvtár céljai + 19. verziózott sablonok + utánkövetés (5. és 12. nap, max. 2, csak válasz nélkül). */
let userId = '', gameId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
  await linkThreadsPending(50);
  gameId = (await q1<{ id: string }>(`SELECT id FROM games WHERE name = 'Lantern Drift'`))!.id;
});
afterAll(closePool);

const creator = async (n: string) => (await addCreator({ url: `https://www.youtube.com/@${n}`, name: n, followers: 1000, businessEmail: `${n}@example.com`, emailSource: `https://www.youtube.com/@${n}/about` }, userId)).id;
const sent = (cid: string, goal: string, daysAgo: number, replied = false) => q(`INSERT INTO outreach_drafts (creator_id, game_id, goal, status, to_email, subject, body, sent_at, replied_at)
  VALUES ($1, $2, $3, $4, 'x@example.com', 's', 'b', now() - make_interval(days => $5), $6)`, [cid, gameId, goal, replied ? 'valaszolt' : 'elkuldve', daysAgo, replied ? new Date() : null]);

describe('célok', () => {
  it('a leírás 8 sablontípusa megvan (+ launch coverage), minden célnak magyar neve van, és az adatbázis elfogadja', async () => {
    expect([...GOALS].sort()).toEqual(['bemutatkozas', 'embargo', 'fizetett', 'frissites', 'koszonet', 'launch', 'preview', 'tesztkulcs', 'utankovetes']);
    for (const g of GOALS) expect(GOAL_LABEL[g]).toBeTruthy();
    const cid = await creator('goalcheck');
    for (const g of GOALS) await q(`INSERT INTO outreach_drafts (creator_id, game_id, goal, status) VALUES ($1, $2, $3, 'elvetve')`, [cid, gameId, g]);
    for (const g of GOALS) await q(`INSERT INTO outreach_templates (name, goal, body) VALUES ($1, $2, 'x')`, [g, g]);
    await expect(q(`INSERT INTO outreach_templates (name, goal, body) VALUES ('rossz', 'valami', 'x')`)).rejects.toThrow(/goal_check/);
  });

  it('utánkövetés: csak elküldött után; 5. naptól az 1., 12. naptól a 2.; harmadik nincs; válasz után nincs', async () => {
    const a = await creator('fu_a');
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toMatch(/még nem ment ki/);
    await sent(a, 'bemutatkozas', 4);
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toMatch(/5 nappal/);
    await q(`UPDATE outreach_drafts SET sent_at = now() - interval '5 days 1 hour' WHERE creator_id = $1`, [a]);
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toBeNull();
    // a 30 napos szünet az utánkövetésre nem vonatkozik, a sima megkeresésre igen
    expect(await outreachSkipReason(a, gameId, 'bemutatkozas')).toMatch(/30 napon belül/);
    await sent(a, 'utankovetes', 0);
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toMatch(/2\. utánkövetés .* 12 nappal/);
    await q(`UPDATE outreach_drafts SET sent_at = sent_at - interval '8 days' WHERE creator_id = $1 AND goal = 'bemutatkozas'`, [a]);
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toBeNull();
    await sent(a, 'utankovetes', 0);
    expect(await outreachSkipReason(a, gameId, 'utankovetes')).toMatch(/már 2 utánkövetés/);
    const b = await creator('fu_b');
    await sent(b, 'tesztkulcs', 20, true);
    expect(await outreachSkipReason(b, gameId, 'utankovetes')).toMatch(/már válaszolt/);
    // köszönet: csak korábbi megkeresés után, 30 napon belül is
    expect(await outreachSkipReason(b, gameId, 'koszonet')).toBeNull();
    expect(await outreachSkipReason(await creator('fu_c'), gameId, 'koszonet')).toMatch(/még nem ment ki/);
    // a tiltás / leiratkozás minden célnál előbb jön
    await q(`UPDATE creators SET blocked = true WHERE id = $1`, [b]);
    expect(await outreachSkipReason(b, gameId, 'koszonet')).toMatch(/tiltólistán/);
  });

  it('embargós anyag: időpont nélkül nem készül; ha utólag kikerül, nem hagyható jóvá', async () => {
    const a = await creator('emb_a');
    await expect(createOutreachDrafts([a], gameId, 'embargo', 'arctavia', null, userId, { mode: 'ai' })).rejects.toThrow(/embargó időpontját/);
    const r = await createOutreachDrafts([a], gameId, 'embargo', 'arctavia', '2027-01-10T09:00:00.000Z', userId, { mode: 'ai' });
    const id = r.created[0];
    expect(id).toBeTruthy();
    await q(`UPDATE outreach_drafts SET embargo_at = NULL WHERE id = $1`, [id]);
    const v = (await q1<{ version: number }>(`SELECT version FROM outreach_drafts WHERE id = $1`, [id]))!.version;
    await expect(approveOutreach(id, v, userId)).rejects.toThrow(/embargó időpontja kötelező/);
  });
});

describe('verziózott sablonok (V1.8 19.)', () => {
  it('minden mentés új verzió; változatlan mentés nem; régi verzió visszaállítható új verzióként; napló', async () => {
    const id = await saveTemplate({ name: 'Follow-up', goal: 'utankovetes', subject: 'Re: {jatek}', body: 'Hi {nev},\n\nv1\n\n{alairas}' }, userId);
    await saveTemplate({ id, name: 'Follow-up', goal: 'utankovetes', subject: 'Re: {jatek}', body: 'Hi {nev},\n\nv2\n\n{alairas}' }, userId);
    await saveTemplate({ id, name: 'Follow-up', goal: 'utankovetes', subject: 'Re: {jatek}', body: 'Hi {nev},\n\nv2\n\n{alairas}' }, userId);   // nincs változás
    expect((await templateVersions(id)).map((v) => v.version)).toEqual([2, 1]);
    await restoreTemplateVersion(id, 1, userId);
    const vs = await templateVersions(id);
    expect(vs.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(vs[0].body).toContain('v1');
    const t = (await listTemplates()).find((x) => x.id === id)!;
    expect(t).toMatchObject({ version: 3, goal: 'utankovetes' });
    expect(t.body).toContain('v1');
    const log = await q<{ action: string; details: { version: number; restoredFrom?: number } }>(`SELECT action, details FROM audit_log WHERE entity_id = $1 ORDER BY at, id`, [id]);
    expect(log.map((l) => l.action)).toEqual(['template_created', 'template_updated', 'template_restored']);
    expect(log[2].details).toMatchObject({ version: 3, restoredFrom: 1 });
    await expect(restoreTemplateVersion(id, 9, userId)).rejects.toThrow(/Nincs ilyen sablonverzió/);
  });
});

describe('kezdő sablonok (migráció 093)', () => {
  it('minden célhoz egy; az app minden mezőt ki tud tölteni; nincs kitöltendő rész, ár, márkanév, értékelés-kérés', async () => {
    const ts = (await listTemplates()).filter((t) => t.name.startsWith('Kezdő – '));
    expect(ts.map((t) => t.goal).sort()).toEqual([...GOALS].sort());
    const data = { nev: 'Alex', jatek: 'Lantern Drift', alairas: 'Best regards,\nThe Arctavia Team', embargo: embargoText('2027-01-10T09:00:00.000Z') };
    for (const t of ts) {
      expect(t).toMatchObject({ language: 'en', version: 1 });
      const s = renderTemplate(t.subject, data), b = renderTemplate(t.body, data);
      expect([...s.missing, ...b.missing, ...s.unknown, ...b.unknown], t.name).toEqual([]);
      expect(incompleteParts(s.text + '\n' + b.text), t.name).toEqual([]);
      expect(PRICE.test(b.text), t.name).toBe(false);
      expect(b.text, t.name).not.toMatch(/positive review|good review|guarantee/i);
      expect(b.text.replace(data.alairas, ''), t.name).not.toMatch(/arctavia|xreal/i);
      expect(b.text.endsWith(data.alairas), t.name).toBe(true);
    }
    const by = (g: string) => ts.find((t) => t.goal === g)!.body;
    expect(by('utankovetes')).toContain("we won't keep following up");
    expect(by('fizetett')).toContain('clearly disclosed as sponsored');
    expect(by('embargo')).toContain('{embargo}');
    expect((await templateVersions(ts[0].id))).toHaveLength(1);
  });

  it('embargós kezdő sablon szó szerint: a dátum kitöltve, jóváhagyható', async () => {
    const tpl = (await listTemplates()).find((t) => t.goal === 'embargo' && t.name.startsWith('Kezdő – '))!;
    const cid = await creator('emb_tpl');
    const r = await createOutreachDrafts([cid], gameId, 'embargo', 'arctavia', '2027-01-10T09:00:00.000Z', userId, { templateId: tpl.id, mode: 'sablon' });
    const d = (await q1<{ body: string; version: number }>(`SELECT body, version FROM outreach_drafts WHERE id = $1`, [r.created[0]]))!;
    expect(d.body).toContain('under embargo until 10 January 2027 at 09:00 UTC');
    expect(await approveOutreach(r.created[0], d.version, userId)).toEqual({ already: false });
  });
});
