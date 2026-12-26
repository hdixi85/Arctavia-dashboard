import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { asksBuildDespiteKey, mentionsBuild } from '@/lib/build-detect';
import { createIngestKey, ingestBriefing, pendingForChat } from '@/lib/ingest';
import { detectKeys, maskKeys } from '@/lib/keys';
import { decodeEntities, htmlToText } from '@/lib/mail/html-text';
import { accessFrom } from '@/lib/qa-auto';
import { importKeysFromMail } from '@/lib/qa-key-import';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Dani 2026-12-26 (Body Mind Games): „kaptunk promo kodot de megis quest buildet kerunk pedig anelkul is jatszhatnank csak a koddal”. A kód itt kitalált. */
const CODE = 'PITCH-A1B2C3';
const MAIL = `Our next title, *Shoot 'Em Beats*, is a VR/MR rhythm shooter.\r\n\r\nFeel free to use the Meta Store promo code *${CODE}* to try Groovy\r\nLabs.\r\n\r\nWould you be open to a short introductory call?`;
/** a képernyőképen lévő válasz lényege */
const SENT = "Hi Marek,\n\nThank you for introducing Body Mind Games. Which of your titles is the strongest one to start with, and if Shoot 'Em Beats is already playable, could you share a Quest build (a key or a release channel invite to info@arctavia.games) with its planned release window and price?\n\nBest,\nDani";
const GOOD = "Hi Marek,\n\nThank you for introducing Body Mind Games and for the Meta Store promo code. Our team will use it to try Groovy Labs first. If Shoot 'Em Beats already has a playable Quest build, we would be happy to look at it after that.\n\nBest,\nDani";

describe('promókód felismerése', () => {
  it.each([[MAIL, CODE, 'Quest'], [`Here is your Steam key: AB12CD34EF`, 'AB12CD34EF', 'Steam'], ['Redeem code – VRPLAY2026 on the Quest store', 'VRPLAY2026', 'Quest'],
    ['Promo Code: QX7-PLAY9, enjoy the game!', 'QX7-PLAY9', 'ismeretlen'], [MAIL.replace(/\s+/g, ' ').replace(/\*/g, ''), CODE, 'Quest']])('%#', (text, code, platform) => {
    expect(detectKeys(text)).toEqual([{ code, platform }]);
    expect(maskKeys(text)).not.toContain(code);
    expect(mentionsBuild(text)).toBe(true);
    expect(accessFrom(text, [])?.access).toBe('kulcs');
  });
  it.each(['Use promo code SAVE20 for 20% off at our store', 'Your verification code AB12CD for the game store login', 'promo code SUMMER for our game', 'We will send Steam keys soon', 'The Quest key art is attached',
    'our store code base uses UE5', 'Steam keys: 10-20 pcs', '> Feel free to use the Meta Store promo code PITCH-A1B2C3 to try it'])('nem játék-kód: %s', (s) => expect(detectKeys(s)).toEqual([]));
  it('a régi, kötőjeles kulcs egyszer szerepel', () => expect(detectKeys('Steam key: AAAA1-BBBB2-CCCC3')).toEqual([{ code: 'AAAA1-BBBB2-CCCC3', platform: 'Steam' }]));
});

it('buildet kér, a kódot nem említi → hibás; megköszönve, név szerint a másik játékhoz → jó', () => {
  expect(asksBuildDespiteKey(SENT)).toBe(true);
  expect(asksBuildDespiteKey(GOOD)).toBe(false);
  expect(asksBuildDespiteKey('Hi,\n\nThanks, we will take a look and get back to you.')).toBe(false);
  expect(asksBuildDespiteKey('The key you sent does not work, could you share a new Steam key?')).toBe(false);
});

describe('levelezésben', () => {
  let keyId = '', t: { id: string; ptid: string; last: string; game_id: string };
  beforeEach(async () => {
    await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await migrate(false); await seed(false);
    keyId = (await createIngestKey((await q1<{ id: string }>(`SELECT id FROM users WHERE email = 'dani@arctavia.games'`))!.id, 'teszt')).id;
    t = (await q1<typeof t>(`SELECT t.id, t.provider_thread_id AS ptid, t.game_id, (SELECT provider_message_id FROM mail_messages WHERE id = t.last_inbound_id) AS last FROM mail_threads t WHERE t.subject ILIKE '%Publishing pitch: Lantern%'`))!;
    if (!t.game_id) { t.game_id = (await q1<{ id: string }>(`INSERT INTO games (name, norm_name) VALUES ('Groovy Labs', 'groovy labs') RETURNING id`))!.id; await q(`UPDATE mail_threads SET game_id = $2 WHERE id = $1`, [t.id, t.game_id]); }
    await q(`UPDATE mail_messages SET body_text = $2 WHERE thread_id = $1 AND direction = 'in'`, [t.id, MAIL]);
  }, 30000);
  afterAll(closePool);
  const send = async (reply: string) => (await ingestBriefing({ items: [{ providerThreadId: t.ptid, lastInboundMessageId: t.last, priority: 'kozepes', summary: 'Pitch.', suggestedAction: 'Válasz.', needsReply: true,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    waitingFor: '', reply, replyLang: 'en', isNewGame: false, metrics: [], warnings: [], autoCategory: null, tasks: [] } as any] }, keyId)).results[0];
  const pend = async () => (await pendingForChat()).threads.find((x) => x.providerThreadId === t.ptid);

  it('a Claude tudja, hogy van kód és melyik játékhoz (a kód nélkül); a képernyőképen lévő választ az app visszadobja, a javított átmegy', async () => {
    const p = (await pend())!;
    expect(p).toMatchObject({ steamOrQuestBuild: true, receivedKeys: [{ platform: 'Quest' }] });
    expect(p.receivedKeys![0].text).toContain('to try Groovy Labs');
    expect(JSON.stringify(p)).not.toContain(CODE);
    const r = await send(SENT);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('A partner már küldött kódot');
    expect(await send(GOOD)).toMatchObject({ ok: true });
  });
  it('kód nélküli levélnél a build kérése marad', async () => {
    await q(`UPDATE mail_messages SET body_text = 'We are building a VR game.' WHERE thread_id = $1`, [t.id]);
    expect((await pend())!.receivedKeys).toBeUndefined();
    expect(await send(SENT)).toMatchObject({ ok: true });
  });
  it('a már átnézett régi levél kódja a migráció után a kulcstárba kerül (egyszer), a hibás kész választervet a Claude újra megkapja', async () => {
    await q(`UPDATE app_settings SET value = '{"enabled":true,"since":"2000-01-01T00:00:00Z"}' WHERE key = 'qa.key_import'`);
    await send(GOOD);
    await q(`UPDATE drafts SET body = $2 WHERE thread_id = $1 AND status = 'aktiv'`, [t.id, SENT]);
    await q(`INSERT INTO qa_key_scans (message_id, game_id, added, skipped) SELECT last_inbound_id, game_id, 0, '{}' FROM mail_threads WHERE id = $1`, [t.id]);
    const n = async () => (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_keys WHERE game_id = $1 AND platform = 'meta_quest'`, [t.game_id]))!.n;
    await importKeysFromMail();
    expect(await n()).toBe(0);
    expect(await pend()).toBeUndefined();
    await q(readFileSync('db/migrations/124_promo_codes.sql', 'utf8'));
    expect(await pend()).toBeTruthy();
    await importKeysFromMail(); await importKeysFromMail();
    expect(await n()).toBe(1);
  });
});

describe('csak HTML-ben érkezett levél', () => {
  it('sortörések, HTML-jelek és linkek megmaradnak; a stílus és a kód nem kerül bele', () => {
    const t = htmlToText('<html><head><style>p{color:red}</style></head><body><p>Hi&nbsp;Dani,</p><p>Best regards,<br>Marek<br/>Founder &amp; Lead</p><ul><li><a href="https://vimeo.com/u/pitch?a=1&amp;b=2">Pitch video</a></li></ul><a href="https://x.example/">x.example</a><a href="mailto:a@b.c">a@b.c</a></body></html>');
    expect(t).toBe('Hi Dani,\n\nBest regards,\nMarek\nFounder & Lead\n\n- Pitch video <https://vimeo.com/u/pitch?a=1&b=2>\nx.example a@b.c');
  });
  it('ismeretlen és hibás jelölés nem okoz hibát', () => expect(decodeEntities('A &foo; &#233; &#x27; &amp;lt; &#xD800; R&D')).toBe("A &foo; é ' &lt;  R&D"));
});
