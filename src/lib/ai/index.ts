import { q, q1 } from '../db';
import { AnthropicAI, AIError, DEFAULT_MODEL } from './anthropic';
import { DemoAI } from './demo-ai';
import type { AIProvider, EvaluationAI, FollowUp, FollowUpInput, MeetingTime, SpamCheck, StoreVerdict, ThreadSummaryAI, Track, TrackInput, Triage, TriageInput } from './types';

const g = globalThis as unknown as { __ai?: AIProvider; __demo?: DemoAI; __aiTest?: boolean; __aiMode?: { v: AiMode; at: number } };
const wanted = () => (process.env.AI_PROVIDER ?? 'demo').toLowerCase();

/**
 * AI-mód (Beállítások, csak admin): 'kulso' = az app NEM hívja az Anthropic API-t (nincs API-költség); a levelek szabályalapon
 * sorolódnak be, az összefoglalót, a választerveket és a creator-keresést a chat (Claude) készíti, és betöltési kulccsal tölti be.
 * 'api' = a régi működés (az app maga hívja az API-t, költségkerettel). Alapértelmezés: 'kulso'.
 */
export type AiMode = 'kulso' | 'api';
const defaultMode = (): AiMode => (process.env.AI_MODE === 'api' ? 'api' : 'kulso');
export async function refreshAiMode(): Promise<AiMode> {
  const r = await q1<{ value: unknown }>(`SELECT value FROM app_settings WHERE key = 'ai.mode'`).catch(() => null);
  const v: AiMode = r?.value === 'api' ? 'api' : r?.value === 'kulso' ? 'kulso' : defaultMode();
  g.__aiMode = { v, at: Date.now() };
  return v;
}
/** Szinkron lekérdezés (a háttérben 30 mp-enként frissül az adatbázisból). */
export function externalAiMode(): boolean {
  const m = g.__aiMode;
  if (!m || Date.now() - m.at > 30_000) void refreshAiMode();
  return (m?.v ?? defaultMode()) === 'kulso';
}
export async function setAiMode(v: AiMode) {
  await q(`INSERT INTO app_settings (key, value) VALUES ('ai.mode', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(v)]);
  g.__aiMode = { v, at: Date.now() };
}

/** Élesben (Anthropic beállítva) a külső mód aktív-e – ilyenkor a kérések a chatre várnak. */
export function externalActive(): boolean { return wanted() === 'anthropic' && externalAiMode(); }

/** AI_PROVIDER = demo | anthropic. Anthropicnál az ANTHROPIC_API_KEY kell; AI_MODEL felülírhatja a modellt. Külső módban mindig a szabályalapú. */
export function aiProvider(): AIProvider {
  if (g.__aiTest && g.__ai) return g.__ai;
  if (wanted() === 'anthropic' && externalAiMode()) return demo();
  if (!g.__ai) g.__ai = wanted() === 'anthropic' ? new AnthropicAI() : demo();
  return g.__ai;
}
function demo() { return (g.__demo ??= new DemoAI()); }
export function setAIProviderForTests(p: AIProvider | null) { g.__ai = p ?? undefined; g.__aiTest = !!p; }

export type AIResult<T> = { value: T; provider: string; fallback: boolean; error?: string };

/**
 * Triázs: automatikus levélnél / Tájékoztató-szabálynál nem hív külső AI-t (költség, adatvédelem);
 * ha az AI hibázik vagy érvénytelen választ ad, a szabályalapú demó-AI dolgozik, és ezt jelöljük.
 */
export async function runTriage(input: TriageInput, opts: { threadId?: string; skipExternal?: boolean } = {}): Promise<AIResult<Triage>> {
  const p = aiProvider();
  if (p.name === 'demo' || opts.skipExternal) return { value: await demo().triage(input), provider: 'demo', fallback: false };
  try {
    return { value: await (p as AnthropicAI).triage(input, opts.threadId), provider: p.name, fallback: false };
  } catch (e) {
    return { value: await demo().triage(input), provider: 'demo', fallback: true, error: e instanceof AIError ? e.message : (e as Error).message };
  }
}

export async function runFollowUp(input: FollowUpInput, threadId?: string): Promise<AIResult<FollowUp>> {
  const p = aiProvider();
  if (p.name === 'demo') return { value: await demo().followUp(input), provider: 'demo', fallback: false };
  try {
    return { value: await (p as AnthropicAI).followUp(input, threadId), provider: p.name, fallback: false };
  } catch (e) {
    return { value: await demo().followUp(input), provider: 'demo', fallback: true, error: (e as Error).message };
  }
}

/** Projektkövetés: hiba esetén nincs változás (nem állunk vissza találgatásra), a hívó naplózza. */
export async function runTrack(input: TrackInput, threadId?: string): Promise<AIResult<Track> | null> {
  const p = aiProvider();
  try {
    if (p.name === 'demo') return { value: await demo().track(input), provider: 'demo', fallback: false };
    return { value: await (p as AnthropicAI).track(input, threadId), provider: p.name, fallback: false };
  } catch (e) {
    return { value: null as unknown as Track, provider: p.name, fallback: true, error: (e as Error).message };
  }
}

/** Összefoglaló / meeting-időpont / store-értékelés: hiba esetén null (nem találgatunk). */
export async function runSummary(subject: string, messages: TriageInput['messages'], threadId?: string): Promise<ThreadSummaryAI | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().summarize(subject, messages) : await (p as AnthropicAI).summarize(subject, messages, threadId); } catch { return null; }
}
export async function runMeetingTime(today: string, messages: TriageInput['messages'], threadId?: string): Promise<MeetingTime | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().meetingTime(today, messages) : await (p as AnthropicAI).meetingTime(today, messages, threadId); } catch { return null; }
}
export async function runStoreVerdict(context: string, threadId?: string): Promise<StoreVerdict | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().storeVerdict(context) : await (p as AnthropicAI).storeVerdict(context, threadId); } catch { return null; }
}

export async function runSpamCheck(items: { id: string; from: string; subject: string; body: string; attachments: string[] }[]): Promise<SpamCheck | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().spamCheck(items) : await (p as AnthropicAI).spamCheck(items); } catch { return null; }
}

export async function runOverview(data: string): Promise<string | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().overview(data) : await (p as AnthropicAI).overview(data); } catch { return null; }
}

export async function runEvaluate(context: string, threadId?: string): Promise<EvaluationAI | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().evaluate(context) : await (p as AnthropicAI).evaluate(context, threadId); } catch { return null; }
}

/** Becsült ár (USD / millió token) – forrás: platform.claude.com/docs/en/about-claude/pricing (2026-11-30). Env felülírhatja. */
export { PRICE_PER_MTOK, WEB_SEARCH_USD } from './prices';
import { PRICE_PER_MTOK, WEB_SEARCH_USD } from './prices';

export async function aiStatus(): Promise<{ provider: string; model: string | null; detail: string; month: { calls: number; failed: number; inTok: number; outTok: number; searches: number; usd: number | null }; lastError: string | null }> {
  const model = wanted() === 'anthropic' ? (process.env.AI_MODEL || DEFAULT_MODEL) : null;
  const m = await q1<{ calls: number; failed: number; i: string; o: string; s: number }>(`SELECT count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed,
      coalesce(sum(input_tokens),0) AS i, coalesce(sum(output_tokens),0) AS o, coalesce(sum(web_searches),0)::int AS s FROM ai_calls WHERE at >= date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest'`).catch(() => null);
  const last = await q1<{ error: string; at: string }>(`SELECT error, at FROM ai_calls WHERE NOT ok ORDER BY at DESC LIMIT 1`).catch(() => null);
  const inTok = Number(m?.i ?? 0), outTok = Number(m?.o ?? 0);
  const searches = m?.s ?? 0;
  // modellenként számolva (a „Van új?” az erősebb modellel fut, a többi a beállított modellel)
  const start = await q1<{ d: Date }>(`SELECT date_trunc('month', now() AT TIME ZONE 'Europe/Budapest') AT TIME ZONE 'Europe/Budapest' AS d`).catch(() => null);
  const usd = model && start ? await aiCostByModel(new Date(start.d)).catch(() => null) : null;
  const month = { calls: m?.calls ?? 0, failed: m?.failed ?? 0, inTok, outTok, searches, usd };
  if (wanted() !== 'anthropic') return { provider: 'demo', model: null, detail: 'Szabályalapú demó-AI (nem hív külső szolgáltatást).', month, lastError: null };
  if ((await refreshAiMode()) === 'kulso') return { provider: 'kulso', model: null, detail: 'Külső AI mód: az app nem hívja az API-t (nincs API-költség). Az összefoglalót, a választerveket és a creator-keresést a chat készíti, és betöltési kulccsal tölti be.', month, lastError: null };
  if (!process.env.ANTHROPIC_API_KEY) return { provider: 'anthropic', model, detail: 'Hiányzik az ANTHROPIC_API_KEY – a demó-szabályok dolgoznak helyette.', month, lastError: last?.error ?? null };
  return { provider: 'anthropic', model, detail: `Anthropic Claude (${model}). Automatikus leveleket és Tájékoztató-szabály szerinti feladókat nem küld el az AI-nak.`, month, lastError: last?.error ?? null };
}

/** AI-költség (USD) egy időpont óta – az import költségkeretéhez. Demó módban 0; ismeretlen modellárnál null. */
export async function aiCostSince(since: Date): Promise<number | null> {
  if (wanted() !== 'anthropic') return 0;
  return aiCostByModel(since);
}

export async function runGameExtract(context: string, threadId?: string): Promise<import('./types').GameExtract | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().gameExtract(context) : await (p as AnthropicAI).gameExtract(context, threadId); } catch { return null; }
}
export async function runGameStage(context: string): Promise<import('./types').GameStage | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().gameStage(context) : await (p as AnthropicAI).gameStage(context); } catch { return null; }
}

export async function runOutreach(context: string): Promise<import('./types').OutreachAI | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().outreach(context) : await (p as AnthropicAI).outreach(context); } catch { return null; }
}
export async function runCampaignContent(context: string): Promise<import('./types').CampaignContentAI | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().campaignContent(context) : await (p as AnthropicAI).campaignContent(context); } catch { return null; }
}

export async function runBriefingItem(context: string, threadId?: string): Promise<import('./types').BriefingItemAI | null> {
  const p = aiProvider();
  try { return p.name === 'demo' ? await demo().briefingItem(context) : await (p as AnthropicAI).briefingItem(context, threadId); } catch { return null; }
}
/** Költség modellenként összesítve (vegyes modellhasználatnál is pontos). */
export async function aiCostByModel(since: Date): Promise<number | null> {
  const rows = await q<{ model: string; i: string; o: string; s: number }>(`SELECT model, coalesce(sum(input_tokens),0) AS i, coalesce(sum(output_tokens),0) AS o, coalesce(sum(web_searches),0)::int AS s FROM ai_calls WHERE at >= $1 GROUP BY model`, [since]);
  let usd = 0;
  for (const r of rows) { const p = PRICE_PER_MTOK[r.model]; if (!p) { if (Number(r.i) + Number(r.o) > 0 && r.model !== 'demo') return null; continue; } usd += (Number(r.i) * p.in + Number(r.o) * p.out) / 1e6 + r.s * WEB_SEARCH_USD; }
  return usd;
}
