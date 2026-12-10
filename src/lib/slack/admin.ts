import { audit } from '../audit';
import { q, q1 } from '../db';
import { ConflictError } from '../errors';
import { slackApi, slackConfigured, signingSecret, slackToken } from './client';
import { enqueue, outboxList } from './outbox';
import { getSlackSettings, setSlackSettings } from './settings';

/** Integrációk > Slack (8.3) – csak Admin. Titkot nem ad vissza, csak azt, hogy be van-e állítva. */
export async function slackAdminView() {
  const s = await getSlackSettings();
  const [users, outbox, lastIn, lastOut] = await Promise.all([
    q<{ id: string; name: string; email: string; role: string; slack_user_id: string | null }>(`SELECT id, name, email, role, slack_user_id FROM users WHERE active ORDER BY name`),
    outboxList(25),
    q1<{ at: Date; result: string | null }>(`SELECT received_at AS at, result FROM slack_events ORDER BY received_at DESC LIMIT 1`),
    q1<{ at: Date }>(`SELECT sent_at AS at FROM slack_outbox WHERE status = 'sent' ORDER BY sent_at DESC LIMIT 1`),
  ]);
  return { settings: s, tokenSet: !!slackToken(), secretSet: !!signingSecret(), configured: slackConfigured(), users, outbox, lastInbound: lastIn, lastOutbound: lastOut?.at ?? null };
}

const CHANNEL = /^[CG][A-Z0-9]{6,15}$/;
const SLACK_USER = /^[UW][A-Z0-9]{6,15}$/;

export async function saveSlackChannel(channelId: string, appUrl: string, by: string) {
  const c = channelId.trim();
  if (c && !CHANNEL.test(c)) throw new ConflictError('BAD_CHANNEL', 'A csatorna-azonosító pl. C0123ABCD vagy G0123ABCD (Slackben: csatorna neve → Csatorna adatai, legalul).');
  const prev = await getSlackSettings();
  // csatornaváltáskor az éles küldés kikapcsol, és újra ellenőrizni kell
  const patch = c !== prev.channelId ? { channelId: c, live: false, channelCheck: '', checkedAt: null } : { channelId: c };
  await setSlackSettings({ ...patch, appUrl }, by);
  await audit({ userId: by, action: 'slack_channel_set', entityType: 'settings', entityId: 'slack', details: { channelId: c } });
}

/** Csatorna-ellenőrzés: bot-azonosság (auth.test) és csatorna (conversations.info): privát-e, Slack Connecttel megosztott-e. */
export async function checkSlackChannel(by: string): Promise<{ ok: boolean; message: string }> {
  const s = await getSlackSettings();
  if (!slackConfigured()) return { ok: false, message: 'Hiányzik a SLACK_BOT_TOKEN vagy a SLACK_SIGNING_SECRET a szerver beállításaiból (Render → Environment).' };
  if (!s.channelId) return { ok: false, message: 'Előbb add meg a csatorna-azonosítót.' };
  const me = await slackApi('auth.test', {});
  if (!me.ok) return save(false, `A bot nem tud belépni: ${me.error}.`);
  const ch = await slackApi('conversations.info', { channel: s.channelId });
  if (!ch.ok) return save(false, ch.error === 'channel_not_found' ? 'A csatorna nem található, vagy a bot nincs meghívva (Slackben a csatornában: /invite @Arctavia Desk).' : `Slack-hiba: ${ch.error}.`, me);
  const c = ch.channel as { is_private?: boolean; is_ext_shared?: boolean; name?: string } | undefined;
  if (c?.is_ext_shared) return save(false, `A(z) #${c.name ?? ''} csatorna külső szervezettel megosztott (Slack Connect) – ide nem küldünk QA-üzenetet.`, me);
  const warn = c?.is_private ? '' : ' Figyelem: nyilvános csatorna – javasolt a privát. Kulcs, build-link és üzleti adat így sem kerül bele.';
  return save(true, `Rendben: #${c?.name ?? s.channelId} (${c?.is_private ? 'privát' : 'nyilvános'}).${warn}`, me);

  async function save(ok: boolean, message: string, who?: Record<string, unknown>) {
    await setSlackSettings({ channelCheck: ok ? 'ok' : message, checkedAt: new Date().toISOString(), ...(who?.team_id ? { teamId: String(who.team_id) } : {}), ...(who?.user_id ? { botUserId: String(who.user_id) } : {}), ...(ok ? {} : { live: false }) }, by);
    await audit({ userId: by, action: 'slack_channel_checked', entityType: 'settings', entityId: 'slack', details: { ok } });
    return { ok, message };
  }
}

/** Éles küldés be/ki – csak sikeres csatorna-ellenőrzés után kapcsolható be. */
export async function setSlackLive(live: boolean, by: string) {
  const s = await getSlackSettings();
  if (live && (s.channelCheck !== 'ok' || !slackConfigured())) throw new ConflictError('NOT_CHECKED', 'Éles küldés csak sikeres csatorna-ellenőrzés után kapcsolható be.');
  await setSlackSettings({ live }, by);
  await audit({ userId: by, action: live ? 'slack_live_on' : 'slack_live_off', entityType: 'settings', entityId: 'slack' });
}
/** STOP: minden Slack-küldés szünetel (a sor megmarad), az app tovább működik. */
export async function setSlackPaused(paused: boolean, by: string) {
  await setSlackSettings({ paused }, by);
  await audit({ userId: by, action: paused ? 'slack_paused' : 'slack_resumed', entityType: 'settings', entityId: 'slack' });
}
export async function sendSlackTest(by: string) {
  const s = await getSlackSettings();
  if (!s.channelId) throw new ConflictError('NO_CHANNEL', 'Előbb add meg a csatorna-azonosítót.');
  await enqueue('test', null, `test:${Date.now()}`, by, { force: true });
  await audit({ userId: by, action: 'slack_test_queued', entityType: 'settings', entityId: 'slack' });
}
export async function mapSlackUser(userId: string, slackUserId: string | null, by: string) {
  const v = slackUserId?.trim() || null;
  if (v && !SLACK_USER.test(v)) throw new ConflictError('BAD_SLACK_USER', 'A Slack-tagazonosító pl. U0123ABCD (Slackben: profil → ⋮ → Tagazonosító másolása).');
  try {
    const r = await q(`UPDATE users SET slack_user_id = $2 WHERE id = $1 RETURNING id`, [userId, v]);
    if (!r.length) throw new ConflictError('NOT_FOUND', 'Nincs ilyen felhasználó.');
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ConflictError('TAKEN', 'Ez a Slack-azonosító már egy másik felhasználóhoz tartozik.');
    throw e;
  }
  await audit({ userId: by, action: 'slack_user_mapped', entityType: 'user', entityId: userId, details: { slackUserId: v } });
}
