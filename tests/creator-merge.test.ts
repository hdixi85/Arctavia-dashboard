import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addContact, addCreator, creatorDetail, listCreators, setBlocked } from '@/lib/creators';
import { mergeCreators, mergedFields, mergedTarget, possibleDuplicates } from '@/lib/creators/merge';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

let userId = '';
beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  userId = (await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id;
});
afterAll(closePool);

const row = (o: Partial<Parameters<typeof mergedFields>[0]>) => ({ id: 'x', name: 'X', country: '', languages: [], focus: [], business_email: null, email_source: null,
  notes: '', blocked: false, blocked_reason: '', deleted_at: null, ...o });

describe('creator összevonás (V1.8 11.)', () => {
  it('mezők: a tiltás soha nem vész el; e-mail forrással együtt; nyelv / téma unió; jegyzet a megszűnő nevével', () => {
    const f = mergedFields(row({ name: 'Keep', languages: ['en'], focus: ['vr'] }),
      row({ name: 'Drop', country: 'DE', languages: ['de', 'en'], focus: ['quest'], business_email: 'a@b.example', email_source: 'https://x/about', notes: 'jó csatorna', blocked: true, blocked_reason: 'leiratkozott' }));
    expect(f).toMatchObject({ country: 'DE', languages: ['en', 'de'], focus: ['vr', 'quest'], business_email: 'a@b.example', email_source: 'https://x/about', blocked: true, blocked_reason: 'leiratkozott' });
    expect(f.notes).toBe('[Drop] jó csatorna');
    // a megtartott e-mailje és forrása marad (nem keveredik a másik forrásával)
    const g = mergedFields(row({ business_email: 'k@k.example', email_source: 'https://k' }), row({ business_email: 'd@d.example', email_source: 'https://d' }));
    expect(g).toMatchObject({ business_email: 'k@k.example', email_source: 'https://k', blocked: false, blocked_reason: '' });
  });

  it('csatornák, kontaktok, megkeresések, kérések átkerülnek; dupla kontakt és dupla nyitott kérés kimarad; a megszűnő rejtve, a régi link átirányít', async () => {
    const a = await addCreator({ url: 'https://www.youtube.com/@questqueen', name: 'Quest Queen', followers: 1000, languages: ['en'] }, userId);
    const b = await addCreator({ url: 'https://www.tiktok.com/@qqvr', name: 'QQ VR', followers: 5000, businessEmail: 'biz@qq.example', emailSource: 'https://www.tiktok.com/@qqvr' }, userId);
    await addContact(a.id, { kind: 'x', value: '@questqueen' }, userId);
    await addContact(b.id, { kind: 'x', value: '@QuestQueen' }, userId);          // ugyanaz, más betűmérettel → dupla
    await addContact(b.id, { kind: 'discord', value: 'qq#1' }, userId);
    const game = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Brick', 'brick') RETURNING id`))!.id;
    const game2 = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Other', 'other') RETURNING id`))!.id;
    await q(`INSERT INTO outreach_requests (creator_id, game_id, goal, brand) VALUES ($1, $3, 'bemutatkozas', 'arctavia'), ($2, $3, 'bemutatkozas', 'arctavia'), ($2, $4, 'preview', 'arctavia')`, [a.id, b.id, game, game2]);
    await q(`INSERT INTO creator_outreach (creator_id, status, note) VALUES ($1, 'elkuldve', 'régi')`, [b.id]);

    const r = await mergeCreators(a.id, b.id, 'A YouTube-leírásban linkeli a TikTokját', userId);
    expect(r.moved).toMatchObject({ creator_channels: 1, creator_contacts: 1, creator_outreach: 1, outreach_requests: 2 });
    expect(r.skippedRequests).toBe(1);
    const d = (await creatorDetail(a.id))!;
    expect(d.channels.map((c) => c.platform).sort()).toEqual(['tiktok', 'youtube']);
    expect(d.contacts.map((c) => c.kind).sort()).toEqual(['discord', 'x']);
    expect(d.outreach).toHaveLength(1);
    expect(d.creator.business_email).toBe('biz@qq.example');
    const reqs = await q<{ game_id: string; status: string }>(`SELECT game_id, status FROM outreach_requests WHERE creator_id = $1 ORDER BY status`, [a.id]);
    expect(reqs.filter((x) => x.status === 'chatre_var')).toHaveLength(2);       // a megtartott Brick-kérése + az átvett Other-kérés
    expect(reqs.filter((x) => x.status === 'kihagyva')).toHaveLength(1);
    expect(await creatorDetail(b.id)).toBeNull();
    expect(await mergedTarget(b.id)).toBe(a.id);
    expect((await listCreators({} as never)).items.map((x) => x.name)).toEqual(['Quest Queen']);
    const log = await q1<{ details: { dropName: string; reason: string } }>(`SELECT details FROM audit_log WHERE action = 'creator_merged'`);
    expect(log!.details).toMatchObject({ dropName: 'QQ VR', reason: 'A YouTube-leírásban linkeli a TikTokját' });
    // ismételt összevonás / önmagával / indok nélkül: elutasítva
    await expect(mergeCreators(a.id, b.id, 'újra', userId)).rejects.toThrow(/már nem létezik/);
    await expect(mergeCreators(a.id, a.id, 'önmaga', userId)).rejects.toThrow(/önmagával/);
    const c = await addCreator({ url: 'https://www.twitch.tv/qq', name: 'QQ Twitch' }, userId);
    await expect(mergeCreators(a.id, c.id, ' ', userId)).rejects.toThrow(/miért/);
    expect(await creatorDetail(c.id)).not.toBeNull();
  });

  it('tiltott creator beolvasztása után a megtartott is tiltott; a lánc a végső creatorra mutat', async () => {
    const a = await addCreator({ url: 'https://www.youtube.com/@a1', name: 'Alpha' }, userId);
    const b = await addCreator({ url: 'https://www.youtube.com/@b1', name: 'Beta' }, userId);
    const c = await addCreator({ url: 'https://www.youtube.com/@c1', name: 'Gamma' }, userId);
    await setBlocked(c.id, true, 'leiratkozott', userId);
    await mergeCreators(b.id, c.id, 'ugyanaz a személy', userId);
    expect((await creatorDetail(b.id))!.creator).toMatchObject({ blocked: true, blocked_reason: 'leiratkozott' });
    await mergeCreators(a.id, b.id, 'ugyanaz a személy', userId);
    expect((await creatorDetail(a.id))!.creator.blocked).toBe(true);
    expect(await mergedTarget(c.id)).toBe(a.id);
    expect(await mergedTarget(b.id)).toBe(a.id);
  });

  it('lehetséges duplikátum: azonos üzleti e-mail (a törölt nem)', async () => {
    const a = await addCreator({ url: 'https://www.youtube.com/@e1', name: 'Echo', businessEmail: 'same@x.example', emailSource: 'https://s' }, userId);
    const b = await addCreator({ url: 'https://www.tiktok.com/@e2', name: 'Echo TikTok', businessEmail: 'SAME@x.example', emailSource: 'https://s2' }, userId);
    await addCreator({ url: 'https://www.tiktok.com/@e3', name: 'Foxtrot' }, userId);
    expect(await possibleDuplicates(a.id)).toEqual([{ id: b.id, name: 'Echo TikTok', reason: 'email' }]);
    await mergeCreators(a.id, b.id, 'azonos e-mail', userId);
    expect(await possibleDuplicates(a.id)).toEqual([]);
  });
});
