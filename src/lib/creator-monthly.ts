import { q, q1 } from './db';
import { pushToAll } from './push';
import { creatorRefreshState } from './creators';
import { budapestDay } from './time';
import { budapestParts, fromBudapest } from './tz';

/**
 * Havi creator-összefoglaló (V1.8 16.: „havi creator discovery/refresh digest … app és opcionális email”; 11.: havi creatorlista-frissítés).
 * Az előző naptári hónapról (Budapest), a hónap 2-án `at` (alapból 9:00) után egyszer – a havi listafrissítés a hónap 1-jén indul.
 * MINDEN szám az adatbázisból (nincs AI, nincs becslés). Levelet nem küld (az e-mailes változat a leírás szerint opcionális – nincs megépítve),
 * senkit nem keres meg. Értesítés Admin / Csapattagnak; a felület a Creatorok fülön (aki a Creatorokat látja).
 * Követőszám-változás: a két összefoglaló készítésekor rögzített csatornánkénti érték különbsége (a csatorna adatlapján szereplő szám),
 * az első összefoglalónál nincs összevetés.
 */
export type CMCreator = { creatorId: string; name: string; platform: string; from: number; to: number; delta: number };
export type CreatorMonthlyData = {
  month: string; monthEnd: string;
  list: { active: number; blocked: number; newTotal: number; newByOrigin: Record<string, number>; newCreators: { id: string; name: string }[]; blockedInMonth: number };
  refresh: { lastSuccessAt: string | null; pending: number; measuredInMonth: number };
  followers: { prevMonth: string | null; prevAt: string | null; compared: number; totalDelta: number; up: CMCreator[]; down: CMCreator[] };
  discovery: { results: number; byChannel: Record<string, number>; searches: number };
  outreach: { requested: number; sent: number; replied: number; failed: number };
};
export type CreatorMonthlyReport = { month: string; created_at: string; headline: string; data: CreatorMonthlyData };
type Snap = Record<string, { creatorId: string; name: string; platform: string; followers: number }>;

const MAX_NEW = 10, MAX_UP = 5, MAX_DOWN = 3;

/** A riport hónapja: az előző hónap 1-je 0:00-tól ennek a hónapnak az 1-je 0:00-jáig (Budapest); mikortól készülhet: e hónap 2-a, `at`. */
export function reportMonth(now: Date, at = '09:00') {
  const p = budapestParts(now);
  const [h, m] = at.split(':').map(Number);
  const from = fromBudapest(p.y, p.mo - 1, 1, 0, 0), to = fromBudapest(p.y, p.mo, 1, 0, 0);
  return { month: budapestDay(from), monthEnd: budapestDay(fromBudapest(p.y, p.mo, 0, 12, 0)), from, to, dueAt: fromBudapest(p.y, p.mo, 2, h, m) };
}

/** Követőszám-különbség a két pillanatkép között – csak a mindkettőben szereplő csatornákra (tiszta függvény). */
export function followerChange(prev: Snap | null, cur: Snap): Pick<CreatorMonthlyData['followers'], 'compared' | 'totalDelta' | 'up' | 'down'> {
  if (!prev) return { compared: 0, totalDelta: 0, up: [], down: [] };
  const rows: CMCreator[] = [];
  for (const [id, c] of Object.entries(cur)) {
    const p = prev[id];
    if (!p) continue;
    rows.push({ creatorId: c.creatorId, name: c.name, platform: c.platform, from: p.followers, to: c.followers, delta: c.followers - p.followers });
  }
  return {
    compared: rows.length, totalDelta: rows.reduce((s, r) => s + r.delta, 0),
    up: rows.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, MAX_UP),
    down: rows.filter((r) => r.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, MAX_DOWN),
  };
}

export function creatorMonthlyHeadline(d: Pick<CreatorMonthlyData, 'list' | 'outreach' | 'discovery'>): string {
  return [`Múlt hónapban ${d.list.newTotal} új creator került a listára`, d.discovery.results ? `${d.discovery.results} új creator-találat` : '',
    `${d.outreach.sent} megkeresés ment ki`, d.outreach.replied ? `${d.outreach.replied} válasz jött` : '',
    d.list.blockedInMonth ? `${d.list.blockedInMonth} tiltás / leiratkozás` : '', `a listán ${d.list.active} aktív creator`].filter(Boolean).join(', ') + '.';
}

async function snapshot(): Promise<Snap> {
  const rows = await q<{ id: string; creator_id: string; name: string; platform: string; followers: number }>(
    `SELECT ch.id, ch.creator_id, c.name, ch.platform, ch.followers FROM creator_channels ch JOIN creators c ON c.id = ch.creator_id
      WHERE c.deleted_at IS NULL AND ch.followers IS NOT NULL`);
  return Object.fromEntries(rows.map((r) => [r.id, { creatorId: r.creator_id, name: r.name, platform: r.platform, followers: Number(r.followers) }]));
}

export async function buildCreatorMonthly(now = new Date(), at = '09:00'): Promise<{ data: CreatorMonthlyData; snap: Snap }> {
  const m = reportMonth(now, at);
  const range = [m.from, m.to];
  const counts = (await q1<{ active: number; blocked: number }>(`SELECT count(*) FILTER (WHERE NOT blocked)::int AS active, count(*) FILTER (WHERE blocked)::int AS blocked FROM creators WHERE deleted_at IS NULL`))!;
  const fresh = await q<{ id: string; name: string; origin: string }>(`SELECT id, name, origin FROM creators WHERE deleted_at IS NULL AND created_at >= $1 AND created_at < $2 ORDER BY created_at, name`, range);
  const newByOrigin: Record<string, number> = {};
  for (const c of fresh) newByOrigin[c.origin] = (newByOrigin[c.origin] ?? 0) + 1;
  // a hónapban tiltott / leiratkozott creatorok, akik most is tiltottak
  const blockedInMonth = (await q1<{ n: number }>(`SELECT count(DISTINCT a.entity_id)::int AS n FROM audit_log a JOIN creators c ON c.id::text = a.entity_id
      WHERE a.action = 'creator_blocked' AND a.at >= $1 AND a.at < $2 AND c.blocked AND c.deleted_at IS NULL`, range))!.n;
  const st = await creatorRefreshState();
  const measuredInMonth = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM creator_channels WHERE measured_at >= $1 AND measured_at < $2`, range))!.n;
  const res = await q<{ channel: string; n: number }>(`SELECT r.channel, count(*)::int AS n FROM influencer_results r JOIN influencer_searches s ON s.id = r.search_id
      WHERE s.created_at >= $1 AND s.created_at < $2 AND NOT s.demo AND NOT r.known GROUP BY r.channel ORDER BY r.channel`, range);
  const searches = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM influencer_searches WHERE created_at >= $1 AND created_at < $2 AND NOT demo`, range))!.n;
  const out = (await q1<{ requested: number; sent: number; replied: number; failed: number }>(`SELECT
      (SELECT count(*)::int FROM outreach_requests WHERE created_at >= $1 AND created_at < $2) AS requested,
      (SELECT count(*)::int FROM outreach_drafts WHERE sent_at >= $1 AND sent_at < $2 AND status IN ('elkuldve', 'valaszolt')) AS sent,
      (SELECT count(*)::int FROM outreach_drafts WHERE replied_at >= $1 AND replied_at < $2) AS replied,
      (SELECT count(*)::int FROM outreach_drafts WHERE status = 'sikertelen' AND updated_at >= $1 AND updated_at < $2) AS failed`, range))!;
  const snap = await snapshot();
  const prev = await q1<{ month: string; created_at: Date; snapshot: Snap }>(`SELECT month::text AS month, created_at, snapshot FROM creator_monthly_reports WHERE month < $1 ORDER BY month DESC LIMIT 1`, [m.month]);
  return {
    snap,
    data: {
      month: m.month, monthEnd: m.monthEnd,
      list: { active: counts.active, blocked: counts.blocked, newTotal: fresh.length, newByOrigin, newCreators: fresh.slice(0, MAX_NEW).map((c) => ({ id: c.id, name: c.name })), blockedInMonth },
      refresh: { lastSuccessAt: st.lastSuccessAt, pending: st.pending, measuredInMonth },
      followers: { prevMonth: prev?.month ?? null, prevAt: prev ? new Date(prev.created_at).toISOString() : null, ...followerChange(prev?.snapshot ?? null, snap) },
      discovery: { results: res.reduce((s, r) => s + r.n, 0), byChannel: Object.fromEntries(res.map((r) => [r.channel, r.n])), searches },
      outreach: out,
    },
  };
}

/**
 * A hónap 2-án `at` után EGYSZER az előző hónapról; ha kimaradt (a szerver nem futott), a hónap későbbi napján pótolja.
 * Értesítés Admin / Csapattagnak + push. Levelet nem küld.
 */
export async function creatorMonthlyTick(now = new Date(), at = process.env.CREATOR_MONTHLY_TIME ?? '09:00'): Promise<{ sent: boolean; headline?: string }> {
  const m = reportMonth(now, at);
  if (now < m.dueAt) return { sent: false };
  if (await q1('SELECT 1 FROM creator_monthly_reports WHERE month = $1', [m.month])) return { sent: false };
  const { data, snap } = await buildCreatorMonthly(now, at);
  const headline = creatorMonthlyHeadline(data);
  const ins = await q(`INSERT INTO creator_monthly_reports (month, headline, data, snapshot) VALUES ($1, $2, $3, $4) ON CONFLICT (month) DO NOTHING RETURNING month`,
    [m.month, headline, JSON.stringify(data), JSON.stringify(snap)]);
  if (!ins.length) return { sent: false };
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/kreatorok?havi=1' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['👥 Havi creator-összefoglaló', headline]);
  await pushToAll({ title: '👥 Havi creator-összefoglaló', body: headline, url: '/kreatorok?havi=1' });
  return { sent: true, headline };
}

/** A legutóbbi összefoglalók (legfrissebb elöl), a csatorna-pillanatkép nélkül. */
export async function recentCreatorMonthly(limit = 3): Promise<CreatorMonthlyReport[]> {
  return q<CreatorMonthlyReport>(`SELECT month::text AS month, created_at, headline, data FROM creator_monthly_reports ORDER BY month DESC LIMIT $1`, [limit]);
}
