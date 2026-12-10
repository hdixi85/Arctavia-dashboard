import { pool, q, q1 } from '../db';
import { aiProvider, externalActive } from '../ai/index';
import { AIError } from '../ai/anthropic';
import { addEvent } from '../projects';
import { pushToAll } from '../push';
import { ConflictError } from '../errors';
import { type MarketResult, type ProjectSnapshot, type Scope, type Source, type Usage, runMarketAI } from './ai';
import { type ChartsData, type QuestData, type SteamData, metaIdFromUrl, questData, steamAppIdFromUrl, steamCharts, steamData, steamFindAppId } from './sources';

export type Measurement = {
  title: string;
  steam: SteamData | null; steamNote?: string;
  charts: ChartsData | null;
  quest: QuestData | null; questNote?: string;
};
export type AnalysisRow = {
  id: string; project_id: string; version: number; status: 'varakozik' | 'fut' | 'kesz' | 'hiba'; scope: Scope;
  requested_at: string; started_at: string | null; finished_at: string | null; requested_by_name: string | null;
  input: ProjectSnapshot | Record<string, never>; result: (MarketResult & { filtered?: number; demo?: boolean }) | null;
  measurements: Measurement[] | null; sources: Source[]; cost: Partial<Usage>; error: string | null;
};

const VR_RE = /\b(vr|quest|psvr2?|ps vr2?|steamvr|pc ?vr|vision ?pro|pico|index|rift|xr)\b/i;
/** VR-pitchnél VR játékok, nem VR-esnél nem VR-esek; ha mindkettő szerepel: vegyes; ha nincs platform: az AI dönt a leírásból. */
export function scopeFor(platforms: string[], genre = ''): Scope {
  const ps = platforms.map((p) => p.trim()).filter(Boolean);
  if (!ps.length) return VR_RE.test(genre) ? 'vr' : 'ismeretlen';
  const vr = ps.filter((p) => VR_RE.test(p)).length;
  return vr === ps.length ? 'vr' : vr === 0 ? 'nem_vr' : 'vegyes';
}

export async function requestAnalysis(projectId: string, userId: string | null): Promise<{ id: string; version: number }> {
  const p = await q1<{ deleted_at: string | null }>(`SELECT deleted_at FROM projects WHERE id = $1`, [projectId]);
  if (!p) throw new ConflictError('NOT_FOUND', 'Nincs ilyen projekt.');
  if (p.deleted_at) throw new ConflictError('DELETED', 'Kukában lévő projekthez nem indítható elemzés.');
  try {
    const r = await q1<{ id: string; version: number }>(
      `INSERT INTO market_analyses (project_id, version, requested_by)
       VALUES ($1, coalesce((SELECT max(version) FROM market_analyses WHERE project_id = $1), 0) + 1, $2) RETURNING id, version`, [projectId, userId]);
    return r!;
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ConflictError('RUNNING', 'Ehhez a projekthez már fut egy piacelemzés.');
    throw e;
  }
}

export async function listAnalyses(projectId: string, limit = 10): Promise<AnalysisRow[]> {
  return q<AnalysisRow>(`SELECT a.*, u.name AS requested_by_name FROM market_analyses a LEFT JOIN users u ON u.id = a.requested_by
    WHERE a.project_id = $1 ORDER BY a.version DESC LIMIT $2`, [projectId, limit]);
}

async function snapshot(projectId: string): Promise<{ snap: ProjectSnapshot; scope: Scope; name: string; kind: string }> {
  const p = await q1<{ name: string; partner: string | null; genre: string; platforms: string[]; business_model: string; description: string; kind: string }>(
    `SELECT name, partner, genre, platforms, business_model, description, kind FROM projects WHERE id = $1`, [projectId]);
  if (!p) throw new Error('A projekt már nem létezik.');
  const gists = await q<{ gist: string }>(`SELECT gist FROM mail_threads WHERE project_id = $1 AND gist <> '' ORDER BY last_message_at DESC NULLS LAST LIMIT 8`, [projectId]).catch(() => []);
  const snap: ProjectSnapshot = { name: p.name, partner: p.partner ?? '', genre: p.genre, platforms: p.platforms ?? [], businessModel: p.business_model, description: p.description, mailGists: gists.map((g) => g.gist) };
  return { snap, scope: scopeFor(snap.platforms, snap.genre), name: p.name, kind: p.kind };
}

/** A hasonló játékok számait közvetlenül a forrásból kérjük le (Steam, SteamCharts, vrdb). */
export async function measure(comps: MarketResult['comparables']): Promise<Measurement[]> {
  const out: Measurement[] = [];
  for (const c of comps) {
    const m: Measurement = { title: c.title, steam: null, charts: null, quest: null };
    const pcOrSteam = !!c.steamUrl || c.platforms.some((p) => /pc|steam|windows|mac|linux/i.test(p));
    if (pcOrSteam) {
      const appId = steamAppIdFromUrl(c.steamUrl) ?? (await steamFindAppId(c.title));
      if (appId) {
        const s = await steamData(appId, c.title);
        m.steam = s.data; m.steamNote = s.note;
        if (s.data) m.charts = await steamCharts(appId);
      } else m.steamNote = 'Nem találtam egyértelmű Steam-oldalt.';
    }
    const onQuest = !!c.questUrl || c.platforms.some((p) => /quest|meta/i.test(p));
    if (onQuest) {
      const r = await questData(c.title, metaIdFromUrl(c.questUrl));
      m.quest = r.data; m.questNote = r.note;
    }
    out.push(m);
  }
  return out;
}

async function notifyAll(title: string, body: string, url: string) {
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, $3 FROM users WHERE active AND role IN ('admin', 'csapattag')`, [title, body, url]).catch(() => {});
  await pushToAll({ title, body, url }).catch(() => {});
}

/** Beragadt futás (pl. újraindult a worker) – 20 perc után hibára állítjuk, hogy újra lehessen indítani. */
export async function failStale(): Promise<number> {
  const r = await pool().query(`UPDATE market_analyses SET status = 'hiba', finished_at = now(), error = 'A futás megszakadt (újraindult a háttérfolyamat). Indítsd újra.'
    WHERE status = 'fut' AND started_at < now() - interval '20 minutes'`);
  return r.rowCount ?? 0;
}

/** A sorban álló legrégebbi elemzés lefuttatása. Visszaadja a feldolgozott elemzés azonosítóját (vagy null-t). */
export async function runNextMarketJob(): Promise<string | null> {
  const job = await q1<{ id: string; project_id: string; version: number }>(
    `UPDATE market_analyses SET status = 'fut', started_at = now()
     WHERE id = (SELECT id FROM market_analyses WHERE status = 'varakozik' ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING id, project_id, version`);
  if (!job) return null;
  let name = 'projekt', kind = 'asztalon';
  try {
    const s = await snapshot(job.project_id);
    name = s.name; kind = s.kind;
    await q(`UPDATE market_analyses SET input = $2, scope = $3 WHERE id = $1`, [job.id, JSON.stringify(s.snap), s.scope]);

    let result: MarketResult & { filtered?: number; demo?: boolean };
    let sources: Source[] = [];
    let cost: Usage = { inTok: 0, outTok: 0, searches: 0, usd: 0 };
    if (aiProvider().name !== 'anthropic') {
      result = { summary: externalActive() ? 'Külső AI mód: az app nem hív AI-t. A piacelemzést kérd a chatben (Claude) – ott forrásokkal elkészül.' : 'Demó mód: a piacelemzéshez az Anthropic AI (webes keresés) kell, ezért most nem készült valódi elemzés.', comparables: [], trends: [], risks: [], positioning: [], missing: ['Minden adat – demó módban nincs webes keresés.'], demo: true };
    } else {
      const r = await runMarketAI(job.project_id, s.snap, s.scope);
      result = { ...r.result, filtered: r.filtered };
      sources = r.sources; cost = r.usage;
    }
    const measurements = await measure(result.comparables);
    await q(`UPDATE market_analyses SET status = 'kesz', finished_at = now(), result = $2, measurements = $3, sources = $4, cost = $5 WHERE id = $1`,
      [job.id, JSON.stringify(result), JSON.stringify(measurements), JSON.stringify(sources), JSON.stringify(cost)]);
    await addEvent(null, { projectId: job.project_id, kind: 'piacelemzes', substantive: false,
      text: `Piacelemzés kész (${job.version}. verzió): ${result.comparables.length} hasonló játék, ${sources.length} forrás${cost.usd ? `, költség ≈ $${cost.usd.toFixed(2)}` : ''}.` });
    await notifyAll(`Piacelemzés kész: ${name}`, `${job.version}. verzió – ${result.comparables.length} hasonló játék.`, `/${kind === 'asztalon' ? 'asztalon' : 'projektek'}/${job.project_id}#piacelemzes`);
  } catch (e) {
    const msg = e instanceof AIError ? e.message : 'Váratlan hiba: ' + (e as Error).message;
    await q(`UPDATE market_analyses SET status = 'hiba', finished_at = now(), error = $2 WHERE id = $1`, [job.id, msg.slice(0, 500)]);
    await addEvent(null, { projectId: job.project_id, kind: 'piacelemzes', substantive: false, text: `A piacelemzés (${job.version}. verzió) nem sikerült: ${msg.slice(0, 200)}` }).catch(() => {});
    await notifyAll(`Piacelemzés sikertelen: ${name}`, msg.slice(0, 160), `/${kind === 'asztalon' ? 'asztalon' : 'projektek'}/${job.project_id}#piacelemzes`);
  }
  return job.id;
}
