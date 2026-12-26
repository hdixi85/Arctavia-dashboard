import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { counts, listCards, syncInbox, threadAction } from '@/lib/inbox';
import { kpis, items, overview, refreshSummary } from '@/lib/overview';
import { forwardToTeam } from '@/lib/forward';
import { activeTopics } from '@/lib/topics';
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
const tid = async (s: string) => (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE subject LIKE $1 LIMIT 1`, [s]))!.id;

describe('Áttekintés', () => {
  it('számok, játékmegkeresés felismerése, teendők: a legfrissebb levél elöl', async () => {
    const k = await kpis();
    expect(k.newEmails).toBe((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE hidden_at IS NULL AND category = 'normal' AND state = 'valaszra_var'`))!.n);  // „válaszra vár” csempe
    expect(k.newPitches).toBeGreaterThan(0);                     // a demóadatban van pitch (Lantern Drift)
    expect((await q1<{ is_pitch: boolean }>(`SELECT is_pitch FROM mail_threads WHERE subject LIKE 'Publishing pitch: Lantern Drift%'`))!.is_pitch).toBe(true);
    const its = await items();
    const ts = its.map((c) => new Date(c.last_message_at as unknown as string).getTime());
    expect(ts.length).toBeGreaterThan(1);
    expect(ts.every(Number.isFinite)).toBe(true);
    for (const part of [its.filter((x) => x.decision), its.filter((x) => !x.decision)]) {   // Dani 2026-12-22: elöl ami rád vár, utána a Claude-é; mindkettőben a legfrissebb elöl
      // Dani 2026-12-26 („csak a napi legfontosabb”): a részen belül a magas prioritású elöl, azon belül a legfrissebb
      const at = part.map((x) => [x.priority === 'surgos' ? 1 : 0, new Date(x.last_message_at as unknown as string).getTime()]);
      expect(at).toEqual([...at].sort((a, b) => b[0] - a[0] || b[1] - a[1]));
    }
    expect(its[0].last_in_body).toBeTruthy();
  });
  it('vezetői összefoglaló: elkészül, és ha az alap nem változott, nem kér újat', async () => {
    expect((await overview()).summary).toBeNull();
    expect(await refreshSummary()).toBe(true);
    const o = await overview();
    expect(o.summary!.text.length).toBeGreaterThan(10);
    expect(o.stale).toBe(false);
    expect(await refreshSummary()).toBe(false);
  });
});

describe('Törlés innen', () => {
  it('eltűnik a listákból és a számokból, a Törölt nézetben visszaállítható; új bejövő levélre újra megjelenik', async () => {
    const id = await tid('Hollow Keep VR%');
    const open = async () => { const c = await counts(); return c.dontes + c.ai_pending; };   // döntésre vár + AI-feldolgozásra vár
    const before = await open();
    await threadAction(id, { type: 'torles' }, userId);
    expect((await listCards('dontes')).some((c) => c.id === id)).toBe(false);
    expect(await open()).toBe(before - 1);
    expect((await activeTopics()).some((t) => t.name.includes('Hollow Keep'))).toBe(false);
    expect((await listCards('torolt')).map((c) => c.id)).toContain(id);
    expect(await q1(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [id])).toBeNull();
    await threadAction(id, { type: 'visszaallit' }, userId);
    expect((await listCards('torolt')).length).toBe(0);
    await threadAction(id, { type: 'torles' }, userId);
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
             VALUES ('ov-new', 't-hollow', 'in', 'sam@emberforge.example', 'Sam', '{info@arctavia.games}', '{}', 'Re: Hollow Keep VR', 'Any news?', '[]', '{}', now() + interval '1 minute')`);
    await syncInbox();
    expect((await q1<{ hidden_at: string | null }>(`SELECT hidden_at FROM mail_threads WHERE id = $1`, [id]))!.hidden_at).toBeNull();
  });
});

describe('Továbbítás Márknak', () => {
  it('új levélként megy Márknak az info@ címről, a beérkezőbe nem kerül vissza', async () => {
    const id = await tid('Hollow Keep VR%');
    const r = await forwardToTeam(id, 'Nézd meg a buildet', userId);
    expect(r.to).toEqual(['mark.ablonczy@arctavia.games']);
    const m = await q1<{ to_addrs: string[]; subject: string; body_text: string; provider_thread_id: string }>(`SELECT to_addrs, subject, body_text, provider_thread_id FROM demo_mailbox WHERE subject LIKE 'Fwd:%'`);
    expect(m!.to_addrs).toEqual(['mark.ablonczy@arctavia.games']);
    expect(m!.body_text).toContain('Nézd meg a buildet');
    expect(m!.body_text).toContain('Továbbított levél');
    const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads`))!.n;
    await syncInbox();
    expect((await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads`))!.n).toBe(n);
  });
});
