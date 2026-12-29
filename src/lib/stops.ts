import { q, q1 } from './db';
import { audit } from './audit';
import { ConflictError } from './errors';

/**
 * 20. Vészleállítás – globálisan és modulonként (V1.8 20.):
 *   STOP email send / STOP spend / STOP workers / STOP Slack (a Slack-STOP a meglévő Slack-beállítás, `slack.paused`).
 *   STOP publish: a videók kitétele a saját YouTube-csatornára (Dani 2026-12-29); a folyamatban lévő feltöltés is megáll a következő darabnál.
 * Bekapcsolni Admin és Csapattag tudja (vészfék – bárki meghúzhatja, akinek küldési joga van); feloldani CSAK admin.
 * Az olvasás (Gmail-levelek beolvasása) STOP workers alatt is fut: „az olvasási/adatgyűjtési modulok külön tovább működhetnek”.
 * Hiba esetén zárva marad (fail closed): ha a STOP-állapot nem olvasható, a levélküldés tiltott.
 */
export const STOP_KEYS = ['email', 'spend', 'workers', 'publish'] as const;
export type StopKey = (typeof STOP_KEYS)[number];
export type StopEntry = { on: boolean; by: string | null; byName?: string | null; at: string | null; reason: string | null };
export type Stops = Record<StopKey, StopEntry>;

export const STOP_LABEL: Record<StopKey | 'slack', string> = {
  email: 'Levélküldés', spend: 'Költés (fizetős AI- és API-hívás)', workers: 'Háttérfolyamatok', slack: 'Slack-üzenetek', publish: 'Publikálás',
};
export const STOP_EXPLAIN: Record<StopKey | 'slack', string> = {
  email: 'Semmilyen levél nem megy ki: válasz, creator-megkeresés, csapat-összefoglaló, továbbítás, meghívó. A jóváhagyásra váró tervezetek megmaradnak.',
  spend: 'Nincs fizetős hívás: az Anthropic API (API módban) és az X (Twitter) posztszám-lekérés szünetel. Az ingyenes adatgyűjtés fut.',
  workers: 'A háttérfeladatok szünetelnek (feldolgozás, emlékeztető, megkeresés-sor, adatletöltés, Slack-sor). A Gmail-levelek beolvasása tovább fut.',
  slack: 'Semmilyen Slack-üzenet nem megy ki; a sor megmarad.',
  publish: 'Egyetlen videó sem megy ki a YouTube-ra; a félbehagyott feltöltés feloldás után folytatódik. A már kint lévő videókat nem veszi le.',
};

const OFF: StopEntry = { on: false, by: null, at: null, reason: null };

async function readRaw(): Promise<Partial<Stops>> {
  const r = await q1<{ value: Partial<Stops> }>(`SELECT value FROM app_settings WHERE key = 'stops'`);
  return r?.value ?? {};
}

export async function getStops(): Promise<Stops> {
  const raw = await readRaw();
  const out = {} as Stops;
  for (const k of STOP_KEYS) out[k] = { ...OFF, ...(raw[k] ?? {}), on: raw[k]?.on === true };
  return out;
}

/** A felülethez: ki kapcsolta (név), plusz a Slack-STOP állapota. */
export async function stopsView(): Promise<Stops & { slack: { on: boolean } }> {
  const s = await getStops();
  const ids = STOP_KEYS.map((k) => s[k].by).filter((x): x is string => !!x);
  const names = ids.length ? await q<{ id: string; name: string }>(`SELECT id, coalesce(nullif(name, ''), email) AS name FROM users WHERE id = ANY($1)`, [ids]) : [];
  for (const k of STOP_KEYS) s[k].byName = names.find((n) => n.id === s[k].by)?.name ?? null;
  const slack = await q1<{ value: { paused?: boolean } }>(`SELECT value FROM app_settings WHERE key = 'slack'`);
  return { ...s, slack: { on: slack?.value?.paused === true } };
}

export async function isStopped(k: StopKey): Promise<boolean> {
  try { return (await getStops())[k].on; }
  catch { return k === 'email' || k === 'publish'; }            // fail closed a külső írásra
}
export const emailStopped = () => isStopped('email');
export const publishStopped = () => isStopped('publish');
export const spendStopped = () => isStopped('spend');
export const workersStopped = () => isStopped('workers');

export const EMAIL_STOP_MESSAGE = 'Vészleállítás: a levélküldés le van állítva (Beállítások → Vészleállítás). Semmi nem ment ki.';
export class SendStoppedError extends Error {
  constructor() { super(EMAIL_STOP_MESSAGE); this.name = 'SendStoppedError'; }
}

/** STOP be/ki. Bekapcsolás: Admin vagy Csapattag; feloldás: csak admin. Naplózva. */
export async function setStop(k: StopKey | 'slack', on: boolean, user: { id: string; role: string }, reason?: string | null) {
  if (user.role !== 'admin' && user.role !== 'csapattag') throw new ConflictError('FORBIDDEN', 'Vészleállítást Admin vagy Csapattag kapcsolhat.');
  if (!on && user.role !== 'admin') throw new ConflictError('ADMIN_ONLY', 'A vészleállítást csak admin oldhatja fel.');
  const why = (reason ?? '').trim().slice(0, 300) || null;
  if (k === 'slack') {
    const { setSlackPaused } = await import('./slack/admin');
    await setSlackPaused(on, user.id);
    await audit({ userId: user.id, action: on ? 'stop_on' : 'stop_off', entityType: 'settings', entityId: 'stops', details: { key: k, reason: why } });
    return;
  }
  if (!(STOP_KEYS as readonly string[]).includes(k)) throw new ConflictError('BAD_KEY', 'Ismeretlen kapcsoló.');
  const entry = on ? { on: true, by: user.id, at: new Date().toISOString(), reason: why } : { ...OFF };
  // 2026-12-20 (átnézés): csak a saját kulcsát írja (atomi) – két egyszerre bekapcsolt kapcsoló közül egyik sem veszhet el
  await q(`INSERT INTO app_settings (key, value, updated_at) VALUES ('stops', jsonb_build_object($1::text, $2::jsonb), now())
           ON CONFLICT (key) DO UPDATE SET value = coalesce(app_settings.value, '{}'::jsonb) || jsonb_build_object($1::text, $2::jsonb), updated_at = now()`, [k, JSON.stringify(entry)]);
  await audit({ userId: user.id, action: on ? 'stop_on' : 'stop_off', entityType: 'settings', entityId: 'stops', details: { key: k, reason: why } });
}
