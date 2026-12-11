import { q, q1 } from '../db';

/** Slack-beállítások (app_settings 'slack'): csatorna, workspace, éles küldés (külön admin-engedély), STOP. Titok nincs benne. */
export type SlackSettings = { channelId: string; teamId: string; botUserId: string; live: boolean; paused: boolean; channelCheck: string; checkedAt: string | null; appUrl: string };
export const DEFAULT_SLACK: SlackSettings = { channelId: '', teamId: '', botUserId: '', live: false, paused: false, channelCheck: '', checkedAt: null, appUrl: '' };

export async function getSlackSettings(): Promise<SlackSettings> {
  const r = await q1<{ value: Partial<SlackSettings> }>(`SELECT value FROM app_settings WHERE key = 'slack'`);
  return { ...DEFAULT_SLACK, ...(r?.value ?? {}) };
}
export async function setSlackSettings(patch: Partial<SlackSettings>, userId: string | null): Promise<SlackSettings> {
  const next = { ...(await getSlackSettings()), ...patch };
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('slack', $1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(next), userId]);
  return next;
}
/** A Slack a QA-hoz be van-e kötve (csatorna megadva). Éles küldés ettől még csak „live” mellett. */
export const slackInUse = (s: SlackSettings) => !!s.channelId;
