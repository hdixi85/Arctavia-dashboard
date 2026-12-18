import { describe, expect, it } from 'vitest';
import { autoMoneyBlocked, draftTags, moneyOffer } from '@/lib/draft-tags';

describe('tervezet-címkék', () => {
  it('időpont és pénzügy felismerése; a [kitöltendő] rész nem számít', () => {
    expect(draftTags('Hi Ana, would Tuesday at 15:00 CET work for a call?')).toEqual(['idopont']);
    expect(draftTags('Our standard fee is 2 500 EUR and a 20% revenue share.')).toEqual(['penzugy']);
    expect(draftTags('Funding is not something we offer at the moment.')).toEqual(['penzugy']);
    expect(draftTags('Kedves Mira! Jövő héten küldjük a díjajánlatot.')).toEqual(['idopont', 'penzugy']);
    expect(draftTags('Thanks, we will review the build. [dátum] [díj]')).toEqual([]);
    expect(draftTags('Thank you for the materials, we will get back to you after our evaluation.')).toEqual([]);
  });

  it('önálló küldés (5.3): a tervezett ár megkérdezése nem pénzügyi ajánlat; összeg, díj, százalék, finanszírozás igen', () => {
    const ask = 'Hi,\n\nThank you for sending us your game. Could you also share the planned price of the game and a Steam store link?\n\nBest regards,\nThe Arctavia Team';
    expect(draftTags(ask)).toEqual(['penzugy']);                     // a tájékoztató címke marad (a felületen látszik)
    expect(moneyOffer(ask)).toBe(false);
    expect(autoMoneyBlocked(ask, ['penzugy'])).toBe(false);          // a címke a válasz szövegéből jön → kimehet magától
    expect(moneyOffer('Kérjük, írd meg a játék tervezett eladási árát is.')).toBe(false);
    for (const t of ['We can offer a 30% revenue share.', 'The price would be 19.99.', 'Our fee is 500 EUR.', 'There is no fee, but we take a 30% revenue share.',
      'We could discuss funding later.', 'Az ára 15 euró lenne.', 'Előleget most nem tudunk adni.', 'A minimum guarantee is possible.'])
      expect([t, moneyOffer(t)]).toEqual([t, true]);
    // Dani 2026-12-18 (5A): a „nincs beküldési díj” mondat nem pénzügyi ajánlat (szám / pénznem nélkül)
    for (const t of ['There is no submission fee.', 'There is no submission, review or evaluation fee.', 'Nincs beküldési vagy értékelési díj.',
      'Hi Mira,\n\nThank you for your question. There is no fee for submitting or reviewing your game. Could you send the Steam store link?\n\nBest regards'])
      expect([t, moneyOffer(t)]).toEqual([t, false]);
    for (const t of ['There is no submission fee, but our marketing fee is 2000 EUR.', 'No submission fee; we would discuss a revenue share later.'])
      expect([t, moneyOffer(t)]).toEqual([t, true]);
    // 2026-12-17: hétköznapi szavak nem pénzügy (a régi minta a szavak elejére is illeszkedett: feedback, Feel free, in advance…)
    for (const t of ['Feel free to send us the store link.', 'Thanks for your feedback!', 'Thanks in advance,', 'We will investigate the build.',
      'The advanced demo looks great.', 'A fundamental question first.', 'Gratulálunk a díjnyertes játékhoz!', 'We will review it and get back to you.',
      'Could you share a few gameplay clips?', 'Köszönjük, átnézzük és jelentkezünk.', 'Megszámláljuk a visszajelzéseket.'])
      expect([t, moneyOffer(t), draftTags(t).includes('penzugy')]).toEqual([t, false, false]);
    for (const t of ['We do not take an upfront fee.', 'We can talk about an advance after the evaluation.', 'Payments are made quarterly.', 'Our investors decide.',
      'The game is self-funded.', 'Royalties are paid monthly.', 'Küldd el a díjajánlatot.', 'A költségvetést később nézzük.', 'Számlát kérünk.', 'Fundraising is ongoing.'])
      expect([t, moneyOffer(t)]).toEqual([t, true]);
    // a „Pénzügy” címke nem a válaszból jön (a bejövő levél pénzügyi jelölése, pl. finanszírozást kértek) → ember dönt
    expect(autoMoneyBlocked('Hi,\n\nThank you, could you send us a build?\n\nBest regards,\nThe Arctavia Team', ['penzugy'])).toBe(true);
    expect(autoMoneyBlocked('Hi,\n\nThank you, could you send us a build?\n\nBest regards,\nThe Arctavia Team', [])).toBe(false);
  });
});

import { afterAll, afterEach, beforeEach } from 'vitest';
import { setAIProviderForTests } from '@/lib/ai';
import { DemoAI } from '@/lib/ai/demo-ai';
import type { TriageInput } from '@/lib/ai/types';

/** Teszt-AI: a szabályalapú besorolás, de teljes választervvel (mint egy élő AI). */
class FullReplyAI extends DemoAI {
  override readonly name = 'teszt' as never;
  override async triage(input: TriageInput) {
    const t = await super.triage(input);
    return t.needsReply && !t.draftBody ? { ...t, draftBody: 'Hi Ana,\n\nThank you for your question. We will review it internally and get back to you.\n\nBest regards,\nThe Arctavia Team' } : t;
  }
}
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
    setAIProviderForTests(new FullReplyAI());
  });
  afterEach(() => setAIProviderForTests(null));
  afterAll(closePool);
  it('szabályalapú tartalékkal a díj-kérdésre nincs sablon-tervezet: a szál AI-feldolgozásra vár', async () => {
    setAIProviderForTests(null);
    await mail('t-fp0', 'in', 'ana@frostbyte.example', 'Pitch: Polar Run', 'Hi! What would your fee be for marketing our VR game?', 1);
    expect(await q1(`SELECT d.id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id WHERE t.subject = 'Pitch: Polar Run' AND d.status = 'aktiv'`)).toBeNull();
    const t = await q1<{ ai_pending_at: string | null; state: string }>(`SELECT ai_pending_at, state FROM mail_threads WHERE subject = 'Pitch: Polar Run'`);
    expect(t!.state).toBe('valaszra_var');
    expect(t!.ai_pending_at).not.toBeNull();
  });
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
