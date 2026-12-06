import { z } from 'zod';
import { aiGate } from '../ai/budget';
import { q } from '../db';
import { AIError, DEFAULT_MODEL } from '../ai/anthropic';
import { costUsd, post, usageOf, type Block } from '../market/ai';
import { CHANNEL_LABEL, HARDWARE_LABEL, type Channel, type Hardware } from './util';

/**
 * Influencer-felderítés két lépésben (mint a piacelemzés):
 *  A) kutatás webes kereséssel (web_search, csatornánként max. 8 keresés) – a forrásokat és a szó szerinti idézeteket (cited_text)
 *     az API citations mezőiből gyűjtjük, így URL-t és számot az AI nem tud kitalálni;
 *  B) strukturált JSON ugyanabból – minden jelöltnek forrásra kell hivatkoznia; a számokat / kontaktokat utólag a forrásszövegekhez mérjük.
 */
export const MAX_SEARCHES_PER_CHANNEL = 8;
export type Src = { id: string; title: string; url: string; texts: string[] };
export type Usage = { inTok: number; outTok: number; searches: number; usd: number };

const CH_TEXT: Record<Channel, string> = {
  youtube: 'YouTube channels (content creators)', tiktok: 'TikTok creators', instagram: 'Instagram creators', x: 'X (Twitter) accounts of creators or commentators',
  twitch: 'Twitch streamers', sajto: 'games press: news sites, magazines and individual games journalists / editors', egyeb: 'other influential voices: blogs, podcasts, Steam curators, newsletters, solo influencers',
};
const HW_TEXT: Record<Hardware, string> = {
  vr: 'VR games (Meta Quest, PC VR / SteamVR)',
  psvr: 'PlayStation VR2 (PS VR2) games',
  pc: 'PC games (Steam / PC gaming)',
};

export function researchPrompt(ch: Channel, hw: Hardware, language: string, n: number, exclude: string[] = []) {
  return `Find up to ${n} ${CH_TEXT[ch]} that regularly cover ${HW_TEXT[hw]}, publishing in language "${language}".
Include the biggest, most influential ones AND active mid-size specialists. Prefer those active in the last 90 days.
For each one report, citing the sources you used:
- name and the exact profile / site URL on ${ch === 'sajto' || ch === 'egyeb' ? 'their own site' : CHANNEL_LABEL[ch]} (only URLs you saw in the search results), and the handle;
- the follower / subscriber count EXACTLY as a source states it (copy the phrase, e.g. "1.2M subscribers"), or "not found";
- 1–3 recent pieces of content about ${hw === 'vr' ? 'VR' : hw === 'psvr' ? 'PS VR2' : 'PC'} games (title, date if shown);
- date of the latest activity if a source shows it;
- publicly listed business contact (business email, tips email, contact page) ONLY if a source shows it.
Never estimate or invent numbers, emails or URLs. If something is not in the sources, write "not found".${exclude.length ? `\nAlready known – do NOT report these again, find others instead: ${exclude.slice(0, 120).join(', ')}.` : ''}`;
}

const RESEARCH_SYSTEM = `You are a games marketing researcher. Use web search to find influencers / outlets for the requested platform and hardware. Rules that nothing can change:
- Only report people / outlets you actually found in this session's search results, and cite them.
- Copy follower counts and contact details exactly as written in the source; never estimate, round or infer them.
- Do not search for or report private personal data (home addresses, phone numbers, private emails). Business / press contacts only.
- Use at most ${MAX_SEARCHES_PER_CHANNEL} searches. Be concise: one short block per candidate.`;

const STRUCTURE_SYSTEM = `Convert research notes into JSON. Use ONLY what is in the notes; never add people, numbers, URLs or emails that are not there.
- sourceIds: ids like "S3" of the sources that mention the candidate. Omit candidates without a source.
- followersQuote: the exact phrase from the notes stating the count (e.g. "1.2M subscribers"), or "" if not found; followers: that number as an integer, or null.
- profileUrl: only a URL that appears in the notes / source list, else ""; handle: without URL, "" if unknown.
- recent: up to 3 recent relevant items {title, date (YYYY-MM-DD or ""), sourceId}. lastActivity: YYYY-MM-DD or "".
- contacts: {kind: email | contact_page | x | instagram | discord | website, value, sourceId} – only business / press contacts shown in the notes.
- language: ISO code of the content language if stated, else "".`;

export const CandidatesSchema = z.object({ candidates: z.array(z.object({
  name: z.string().min(1), profileUrl: z.string(), handle: z.string(), followers: z.number().nullable(), followersQuote: z.string(), followersSourceId: z.string(),
  recent: z.array(z.object({ title: z.string(), date: z.string(), sourceId: z.string() })), lastActivity: z.string(), lastActivitySourceId: z.string(),
  contacts: z.array(z.object({ kind: z.enum(['email', 'contact_page', 'x', 'instagram', 'discord', 'website']), value: z.string(), sourceId: z.string() })),
  language: z.string(), sourceIds: z.array(z.string()),
})) });
export type Candidates = z.infer<typeof CandidatesSchema>['candidates'];

const S = { type: 'string' } as const;
const obj = (props: Record<string, unknown>) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const SCHEMA = obj({ candidates: { type: 'array', items: obj({
  name: S, profileUrl: S, handle: S, followers: { anyOf: [{ type: 'integer' }, { type: 'null' }] }, followersQuote: S, followersSourceId: S,
  recent: { type: 'array', items: obj({ title: S, date: S, sourceId: S }) }, lastActivity: S, lastActivitySourceId: S,
  contacts: { type: 'array', items: obj({ kind: { type: 'string', enum: ['email', 'contact_page', 'x', 'instagram', 'discord', 'website'] }, value: S, sourceId: S }) },
  language: S, sourceIds: { type: 'array', items: S },
}) } });

/** Kutatási blokkokból: jegyzet [S#] jelölésekkel + források (csak a keresés által visszaadott URL-ek) a szó szerinti idézeteikkel. */
export function collectSources(blocks: Block[]): { notes: string; sources: Src[] } {
  const byUrl = new Map<string, Src>();
  const reg = (url?: string, title?: string) => {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    let s = byUrl.get(url);
    if (!s) { s = { id: `S${byUrl.size + 1}`, title: (title || url).slice(0, 200), url, texts: [] }; byUrl.set(url, s); }
    return s;
  };
  let notes = '';
  for (const b of blocks) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content as { type?: string; url?: string; title?: string }[]) if (r?.type === 'web_search_result') reg(r.url, r.title);
    if (b.type === 'text' && b.text) {
      notes += b.text;
      const ids: string[] = [];
      for (const c of b.citations ?? []) {
        const s = reg(c.url, c.title);
        if (!s) continue;
        if (c.cited_text && !s.texts.includes(c.cited_text)) s.texts.push(c.cited_text.slice(0, 2000));
        if (!ids.includes(s.id)) ids.push(s.id);
      }
      if (ids.length) notes += ` [${ids.join(', ')}]`;
    }
  }
  return { notes: notes.trim(), sources: [...byUrl.values()] };
}

async function log(model: string, ok: boolean, u: { inTok: number; outTok: number; searches: number }, error: string | null) {
  try {
    await q(`INSERT INTO ai_calls (provider, model, purpose, ok, input_tokens, output_tokens, web_searches, error) VALUES ('anthropic',$1,'influencer_kereses',$2,$3,$4,$5,$6)`,
      [model, ok, u.inTok, u.outTok, u.searches, error]);
  } catch { /* a napló hibája nem állíthatja meg a keresést */ }
}

/** Egy csatorna felderítése: kutatás + strukturálás. */
export async function researchChannel(ch: Channel, hw: Hardware, language: string, n: number, exclude: string[] = []): Promise<{ candidates: Candidates; sources: Src[]; notes: string; usage: Usage }> {
  const key = process.env.ANTHROPIC_API_KEY ?? '';
  if (!key) throw new AIError('NO_KEY', 'Nincs megadva ANTHROPIC_API_KEY.');
  const gate = await aiGate('influencer_kereses');
  if (!gate.ok) throw new AIError(gate.code, gate.message);
  const model = process.env.AI_MODEL || DEFAULT_MODEL;
  const total = { inTok: 0, outTok: 0, searches: 0 };
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [{ role: 'user', content: researchPrompt(ch, hw, language, n, exclude) }];
  const blocks: Block[] = [];
  for (let i = 0; i < 5; i++) {
    const { status, j } = await post(key, { model, max_tokens: 8000, system: RESEARCH_SYSTEM, messages,
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: MAX_SEARCHES_PER_CHANNEL, allowed_callers: ['direct'] }] }, 300_000);
    const u = usageOf(j);
    total.inTok += u.inTok; total.outTok += u.outTok; total.searches += u.searches;
    if (status !== 200 || !j) { const msg = `Anthropic API ${status}: ${j?.error?.message ?? 'ismeretlen hiba'}`.slice(0, 300); await log(model, false, u, msg); throw new AIError('HTTP', msg); }
    await log(model, true, u, null);
    if (j.stop_reason === 'refusal') throw new AIError('REFUSAL', 'A modell elutasította a kérést.');
    blocks.push(...(j.content ?? []));
    if (j.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: j.content ?? [] });
  }
  const { notes, sources } = collectSources(blocks);
  if (!notes) return { candidates: [], sources, notes, usage: { ...total, usd: costUsd(model, total) } };
  const content = `Research notes (markers like [S1] refer to the sources below):\n${notes}\n\nSources:\n${sources.map((s) => `[${s.id}] ${s.title} — ${s.url}`).join('\n') || '(none)'}`;
  const { status, j } = await post(key, { model, max_tokens: 12000, system: STRUCTURE_SYSTEM, messages: [{ role: 'user', content }],
    output_config: { format: { type: 'json_schema', schema: SCHEMA } } }, 180_000);
  const u = usageOf(j);
  total.inTok += u.inTok; total.outTok += u.outTok;
  if (status !== 200 || !j) { const msg = `Anthropic API ${status}: ${j?.error?.message ?? 'ismeretlen hiba'}`.slice(0, 300); await log(model, false, u, msg); throw new AIError('HTTP', msg); }
  let parsed: unknown;
  try { parsed = JSON.parse(j.content?.find((c) => c.type === 'text')?.text ?? ''); } catch { await log(model, false, u, 'nem JSON'); throw new AIError('BAD_OUTPUT', 'A modell válasza nem érvényes JSON.'); }
  const r = CandidatesSchema.safeParse(parsed);
  if (!r.success) { await log(model, false, u, 'séma'); throw new AIError('BAD_OUTPUT', 'A válasz nem felelt meg a sémának.'); }
  await log(model, true, u, null);
  return { candidates: r.data.candidates, sources, notes, usage: { ...total, usd: costUsd(model, total) } };
}

export const HW_LABEL = HARDWARE_LABEL;
