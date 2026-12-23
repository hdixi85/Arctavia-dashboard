import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { slackApi } from '@/lib/slack/client';

/** A valódi kérés formátuma (Dani 2026-12-23: „Csatorna ellenőrzése” → invalid_arguments). A többi Slack-teszt a klienst kiváltja, ezt nem látná. */
let sent: { url: string; type: string; auth: string; body: string }[] = [];
beforeEach(() => {
  sent = []; vi.stubEnv('SLACK_BOT_TOKEN', 'teszt-token');
  vi.stubGlobal('fetch', async (url: string, i: { headers: Record<string, string>; body: string }) => {
    sent.push({ url, type: i.headers['content-type'], auth: i.headers.authorization, body: i.body });
    return new Response('{"ok":true}');
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('conversations.info és chat.getPermalink: űrlap-formátum, a token csak a fejlécben', async () => {
  await slackApi('conversations.info', { channel: 'C0TESZT1' });
  await slackApi('chat.getPermalink', { channel: 'C0TESZT1', message_ts: '1700000000.0001' });
  expect(sent.map((s) => s.type)).toEqual(['application/x-www-form-urlencoded', 'application/x-www-form-urlencoded']);
  expect(sent.map((s) => s.body)).toEqual(['channel=C0TESZT1', 'channel=C0TESZT1&message_ts=1700000000.0001']);
  expect(sent[0]).toMatchObject({ url: 'https://slack.com/api/conversations.info', auth: 'Bearer teszt-token' });
});

it('üzenetküldés és űrlapnyitás: JSON marad (blokkok miatt)', async () => {
  const body = { channel: 'C0TESZT1', text: 'x', blocks: [{ type: 'divider' }] };
  for (const m of ['chat.postMessage', 'chat.update', 'views.open']) await slackApi(m, body);
  expect(sent.every((s) => s.type.startsWith('application/json') && JSON.stringify(JSON.parse(s.body)) === JSON.stringify(body))).toBe(true);
});
