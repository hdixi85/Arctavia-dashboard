import { describe, expect, it } from 'vitest';
import { draftTags } from '@/lib/draft-tags';

describe('tervezet-címkék', () => {
  it('időpont és pénzügy felismerése; a [kitöltendő] rész nem számít', () => {
    expect(draftTags('Hi Ana, would Tuesday at 15:00 CET work for a call?')).toEqual(['idopont']);
    expect(draftTags('Our standard fee is 2 500 EUR and a 20% revenue share.')).toEqual(['penzugy']);
    expect(draftTags('Funding is not something we offer at the moment.')).toEqual(['penzugy']);
    expect(draftTags('Kedves Mira! Jövő héten küldjük a díjajánlatot.')).toEqual(['idopont', 'penzugy']);
    expect(draftTags('Thanks, we will review the build. [dátum] [díj]')).toEqual([]);
    expect(draftTags('Thank you for the materials, we will get back to you after our evaluation.')).toEqual([]);
  });
});

import { afterAll, beforeEach } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { syncInbox } from '@/lib/inbox';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

async function mail(th: string, dir: 'in' | 'out', from: string, subject: string, body: string, sec: number) {
  await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
           VALUES ($1,$2,$3,$4,'X','{info@arctavia.games}','{}',$5,$6,'[]','{}', now() + ($7 || ' seconds')::interval)`, [`dt-${th}-${sec}`, th, dir, from, subject, body, String(sec)]);
  await syncInbox();
}
describe('első megkeresés: a pénzügyi téma nem „döntés”, csak címke', () => {
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(false);
    await seed(false);
  });
  afterAll(closePool);
  it('új pitch díj-kérdéssel: nincs blokkoló jelölés, „Pénzügy” címke van', async () => {
    await mail('t-fp', 'in', 'ana@frostbyte.example', 'Pitch: Glacier Run', 'Hi! What would your fee be for marketing our VR game?', 1);
    const d = await q1<{ risk_flags: string[]; tags: string[] }>(`SELECT d.risk_flags, d.tags FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject = 'Pitch: Glacier Run' AND d.status = 'aktiv'`);
    expect(d!.risk_flags).toEqual([]);
    expect(d!.tags).toContain('penzugy');
  });
  it('futó beszélgetésben (már válaszoltunk) a pénzügyi kérdés továbbra is külön jóváhagyást kér', async () => {
    await mail('t-fp2', 'in', 'ana@frostbyte.example', 'Glacier Run deal', 'Hi, we are interested.', 1);
    await mail('t-fp2', 'out', 'info@arctavia.games', 'Re: Glacier Run deal', 'Great, happy to talk.', 2);
    await mail('t-fp2', 'in', 'ana@frostbyte.example', 'Re: Glacier Run deal', 'What would your fee be?', 3);
    const d = await q1<{ risk_flags: string[] }>(`SELECT d.risk_flags FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject = 'Glacier Run deal' AND d.status = 'aktiv'`);
    expect(d!.risk_flags).toContain('penzugyi');
  });
});
