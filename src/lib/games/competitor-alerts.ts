import { audit } from '../audit';
import { q, q1 } from '../db';
import { pushToAll } from '../push';
import { steamAnnouncements } from '../market/sources';
import { DEFAULT_THRESHOLDS, detectAlerts, type AlertThresholds, type CountSnap } from './competitor-util';

/**
 * Versenytárs-jelzések (leírás 7.1): jelentős értékelés-romlás / -javulás, hirtelen megugró értékelésszám, új hivatalos bejelentés.
 * Csak a belső csapatnak (admin, csapattag) – külső partnernek semmi nem megy. Ugyanarra a változásra nincs ismételt jelzés.
 */

const KEY = 'competitor.alerts';
export async function getThresholds(): Promise<AlertThresholds> {
  const r = await q1<{ value: Partial<AlertThresholds> }>(`SELECT value FROM app_settings WHERE key = $1`, [KEY]);
  return { ...DEFAULT_THRESHOLDS, ...(r?.value ?? {}) };
}
export async function setThresholds(t: AlertThresholds, userId: string) {
  await q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [KEY, JSON.stringify(t), userId]);
  await audit({ userId, action: 'competitor_alert_settings', entityType: 'settings', details: t });
}

/** Hivatalos Steam-bejelentések mentése. Visszaadja az újakat; első gyűjtéskor (még nincs tárolt) nem jelzünk a régiekről. */
export async function storeAnnouncements(gameId: string, appId: number): Promise<{ fresh: { gid: string; title: string; url: string; publishedAt: string }[]; first: boolean } | null> {
  const list = await steamAnnouncements(appId, 10);
  if (!list) return null;
  const known = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM game_announcements WHERE game_id = $1`, [gameId]);
  const fresh: { gid: string; title: string; url: string; publishedAt: string }[] = [];
  for (const a of list) {
    const r = await q(`INSERT INTO game_announcements (game_id, store, gid, title, url, published_at) VALUES ($1, 'steam', $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING gid`,
      [gameId, a.gid, a.title, a.url, a.publishedAt]);
    if (r.length) fresh.push(a);
  }
  return { fresh, first: (known?.n ?? 0) === 0 };
}

const LABEL = { ertekeles_romlas: 'romló értékelések', ertekeles_javulas: 'javuló értékelések', ertekeles_ugras: 'megugrott az értékelésszám', uj_bejelentes: 'új hivatalos bejelentés' } as const;
const nf = new Intl.NumberFormat('hu-HU', { maximumFractionDigits: 1 });

async function emit(own: string, comp: { id: string; name: string }, kind: keyof typeof LABEL, dedupe: string, body: string, details: object): Promise<boolean> {
  // ugyanaz a fajta jelzés ugyanarra a párra 14 napon belül csak egyszer (bejelentésnél bejelentésenként)
  if (kind !== 'uj_bejelentes' && await q1(`SELECT 1 FROM competitor_alerts WHERE game_id = $1 AND competitor_id = $2 AND kind = $3 AND created_at > now() - interval '14 days'`, [own, comp.id, kind])) return false;
  const title = `Versenytárs: ${comp.name} – ${LABEL[kind]}`;
  const r = await q(`INSERT INTO competitor_alerts (game_id, competitor_id, kind, dedupe, title, body, details) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (dedupe) DO NOTHING RETURNING id`,
    [own, comp.id, kind, dedupe, title, body, JSON.stringify(details)]);
  if (!r.length) return false;
  const url = `/jatekok/${own}#versenytarsak`;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role IN ('admin', 'csapattag')`, [title, body, url]);
  await pushToAll({ title, body, url }).catch(() => ({ sent: 0, failed: 0 }));
  return true;
}

/** Egy versenytárs frissítése után: jelzés minden saját játéknál, ahol aktív versenytárs. */
export async function alertsAfterRefresh(competitorId: string, fresh: { gid: string; title: string; url: string; publishedAt: string }[] = [], firstCollection = true): Promise<number> {
  const t = await getThresholds();
  if (!t.enabled) return 0;
  const owners = await q<{ game_id: string }>(`SELECT gc.game_id FROM game_competitors gc JOIN games g ON g.id = gc.game_id AND g.merged_into IS NULL AND g.deleted_at IS NULL
     WHERE gc.competitor_id = $1 AND gc.status = 'aktiv'`, [competitorId]);
  if (!owners.length) return 0;
  const comp = await q1<{ id: string; name: string }>(`SELECT id, name FROM games WHERE id = $1`, [competitorId]);
  if (!comp) return 0;
  const snaps = await q<CountSnap>(`SELECT day::text AS day, reviews_total AS total, positive, negative FROM game_metrics WHERE game_id = $1 AND store = 'steam' AND day >= current_date - 60 ORDER BY day`, [competitorId]);
  const cands = detectAlerts(snaps, t);
  const recent = firstCollection ? [] : fresh.filter((a) => Date.now() - new Date(a.publishedAt).getTime() < 7 * 86_400_000);
  let n = 0;
  for (const o of owners) {
    for (const c of cands) {
      const d = c.details;
      const body = c.kind === 'ertekeles_ugras'
        ? `Az utolsó hét új Steam-értékelése: ${nf.format(Number(d.lastWeek))}, az előző hetek átlaga ${nf.format(Number(d.weeklyBefore))}/hét (pillanatképek különbsége, ${d.from} – ${d.to}).`
        : `Utolsó 30 nap: ${nf.format(Number(d.recentPct))}% pozitív (${d.n} új értékelés), összesen ${nf.format(Number(d.allPct))}%. Forrás: Steam, pillanatképek különbsége (${d.from} – ${d.to}).`;
      if (await emit(o.game_id, comp, c.kind, `${o.game_id}:${competitorId}:${c.kind}:${c.day}`, body, d)) n++;
    }
    for (const a of recent) {
      if (await emit(o.game_id, comp, 'uj_bejelentes', `${o.game_id}:${competitorId}:ann:${a.gid}`, `„${a.title}” (${a.publishedAt.slice(0, 10)}) – hivatalos Steam-bejelentés (frissítés, akció vagy hír).`, { gid: a.gid, url: a.url })) n++;
    }
  }
  return n;
}

export type AlertRow = { id: string; competitorId: string; kind: string; title: string; body: string; createdAt: string; url: string | null };
export async function alertsFor(gameId: string, days = 30): Promise<AlertRow[]> {
  const r = await q<{ id: string; competitor_id: string; kind: string; title: string; body: string; created_at: Date; details: { url?: string } }>(
    `SELECT id, competitor_id, kind, title, body, created_at, details FROM competitor_alerts WHERE game_id = $1 AND created_at > now() - make_interval(days => $2) ORDER BY created_at DESC LIMIT 20`, [gameId, days]);
  return r.map((x) => ({ id: x.id, competitorId: x.competitor_id, kind: x.kind, title: x.title, body: x.body, createdAt: new Date(x.created_at).toISOString(), url: x.details?.url ?? null }));
}
