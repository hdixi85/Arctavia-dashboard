import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { addFact, createGame } from '@/lib/games';
import { checkAuthorize, exchangeToken, issueCode, listGrants, revokeGrant, setMcpEnabled, verifyAccess, type McpUser } from '@/lib/mcp/oauth';
import { handleRpc } from '@/lib/mcp/server';
import { kpis } from '@/lib/overview';
import { safeReturn } from '@/lib/safe-return';
import { POST as registerPOST } from '@/app/api/oauth/register/route';
import { POST as tokenPOST } from '@/app/api/oauth/token/route';
import { POST as mcpPOST, GET as mcpGET } from '@/app/api/mcp/route';
import { GET as prmGET } from '@/app/.well-known/oauth-protected-resource/api/mcp/route';
import { GET as asGET } from '@/app/.well-known/oauth-authorization-server/route';
import { setWaitingOwners } from '@/lib/waiting-owners';
import { WAITING_TOPICS } from '@/lib/waiting-topics';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

/** Hangasszisztens „B” (Dani, 2026-12-14): Claude-csatlakozó – OAuth (DCR + PKCE), csak olvasás, alapból KI. */
type U = { id: string; role: 'admin' | 'csapattag' | 'olvaso' };
let dani: U, mark: U, olvaso: U;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const verifier = () => randomBytes(32).toString('base64url');
const challenge = (v: string) => createHash('sha256').update(v).digest('base64url');
const json = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://desk.example' + url, { method: 'POST', headers: { 'content-type': 'application/json', host: 'desk.example', ...headers }, body: JSON.stringify(body) });
const form = (f: Record<string, string>) => new Request('https://desk.example/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f).toString() });

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  const id = async (email: string) => (await q1<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]))!.id;
  dani = { id: await id('dani@arctavia.games'), role: 'admin' };
  mark = { id: await id('mark.ablonczy@arctavia.games'), role: 'csapattag' };
  const o = await q1<{ id: string }>(`INSERT INTO users (email, name, password_hash, role) VALUES ('olvaso@example.com', 'Olvasó', 'x', 'olvaso') RETURNING id`);
  olvaso = { id: o!.id, role: 'olvaso' };
});
afterAll(closePool);

async function register(): Promise<string> {
  const r = await registerPOST(json('/api/oauth/register', { client_name: 'Claude', redirect_uris: [CB], token_endpoint_auth_method: 'none' }));
  expect(r.status).toBe(201);
  return (await r.json()).client_id;
}
async function connect(u: U = dani) {
  const clientId = await register();
  const v = verifier();
  const code = await issueCode({ client_id: clientId, redirect_uri: CB, code_challenge: challenge(v), code_challenge_method: 'S256', response_type: 'code' }, u);
  const t = await exchangeToken({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CB, code_verifier: v });
  return { clientId, ...t };
}
const rpc = async (token: string, body: unknown) => mcpPOST(json('/api/mcp', body, { authorization: `Bearer ${token}` }));
const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const r = await (await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).json();
  expect(r.result.isError).toBe(false);
  return JSON.parse(r.result.content[0].text);
};

describe('Claude-csatlakozó – OAuth', () => {
  it('alapból KI: regisztráció 403, MCP 401 a leíró címével', async () => {
    expect((await registerPOST(json('/api/oauth/register', { redirect_uris: [CB] }))).status).toBe(403);
    const r = await rpc('ma_' + 'a'.repeat(40), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain('resource_metadata="https://desk.example/.well-known/oauth-protected-resource/api/mcp"');
  });

  it('leírók: erőforrás + engedélyező szerver (DCR, S256, nyilvános kliens)', async () => {
    const prm = await (await prmGET(new Request('https://desk.example/.well-known/oauth-protected-resource/api/mcp', { headers: { host: 'desk.example' } }))).json();
    expect(prm).toMatchObject({ resource: 'https://desk.example/api/mcp', authorization_servers: ['https://desk.example'] });
    const as = await (await asGET(new Request('https://desk.example/.well-known/oauth-authorization-server', { headers: { host: 'desk.example' } }))).json();
    expect(as).toMatchObject({ issuer: 'https://desk.example', registration_endpoint: 'https://desk.example/api/oauth/register', code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], authorization_endpoint: 'https://desk.example/oauth/authorize' });
  });

  it('regisztráció: csak a Claude visszahívási címe; titkos kliens nem', async () => {
    await setMcpEnabled(true, dani.id);
    for (const uri of ['https://evil.example/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'https://claude.ai/other'])
      expect((await registerPOST(json('/api/oauth/register', { redirect_uris: [uri] }))).status, uri).toBe(400);
    expect((await registerPOST(json('/api/oauth/register', { redirect_uris: [CB], token_endpoint_auth_method: 'client_secret_basic' }))).status).toBe(400);
    expect((await registerPOST(json('/api/oauth/register', { redirect_uris: ['https://claude.com/api/mcp/auth_callback'] }))).status).toBe(201);
  });

  it('engedélyezés: S256 kötelező, ismeretlen cím tilos; Olvasó nem kaphat kódot', async () => {
    await setMcpEnabled(true, dani.id);
    const clientId = await register();
    const ch = challenge(verifier());
    expect(await checkAuthorize({ client_id: clientId, redirect_uri: CB, code_challenge: ch, code_challenge_method: 'plain', response_type: 'code' })).toMatchObject({ ok: false });
    expect(await checkAuthorize({ client_id: clientId, redirect_uri: 'https://claude.com/api/mcp/auth_callback', code_challenge: ch, code_challenge_method: 'S256', response_type: 'code' })).toMatchObject({ ok: false });
    expect(await checkAuthorize({ client_id: 'mcp_ismeretlen', redirect_uri: CB, code_challenge: ch, code_challenge_method: 'S256', response_type: 'code' })).toMatchObject({ ok: false });
    expect(await checkAuthorize({ client_id: clientId, redirect_uri: CB, code_challenge: ch, code_challenge_method: 'S256', response_type: 'code' })).toMatchObject({ ok: true });
    await expect(issueCode({ client_id: clientId, redirect_uri: CB, code_challenge: ch, code_challenge_method: 'S256', response_type: 'code' }, olvaso)).rejects.toThrow(/Admin és Csapattag/);
  });

  it('kódcsere: hibás PKCE után a kód is elhasználódik; egyszer használható; kulcsok csak hash-ként', async () => {
    await setMcpEnabled(true, dani.id);
    const clientId = await register();
    const v = verifier();
    const p = { client_id: clientId, redirect_uri: CB, code_challenge: challenge(v), code_challenge_method: 'S256', response_type: 'code' };
    const code1 = await issueCode(p, dani);
    const bad = await tokenPOST(form({ grant_type: 'authorization_code', code: code1, client_id: clientId, redirect_uri: CB, code_verifier: verifier() }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('invalid_grant');
    expect((await tokenPOST(form({ grant_type: 'authorization_code', code: code1, client_id: clientId, redirect_uri: CB, code_verifier: v }))).status).toBe(400);
    const code2 = await issueCode(p, dani);
    const ok = await tokenPOST(form({ grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: CB, code_verifier: v }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    const t = await ok.json();
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600 });
    expect((await tokenPOST(form({ grant_type: 'authorization_code', code: code2, client_id: clientId, redirect_uri: CB, code_verifier: v }))).status).toBe(400);
    const stored = JSON.stringify(await q(`SELECT * FROM mcp_grants`)) + JSON.stringify(await q(`SELECT * FROM mcp_codes`));
    expect(stored).not.toContain(t.access_token);
    expect(stored).not.toContain(t.refresh_token);
    expect(stored).not.toContain(code2);
  });

  it('frissítés forgatással; visszavonás és kikapcsolás azonnal hat', async () => {
    await setMcpEnabled(true, dani.id);
    const a = await connect();
    expect(await verifyAccess(`Bearer ${a.access_token}`)).toMatchObject({ id: dani.id, role: 'admin' });
    const b = await exchangeToken({ grant_type: 'refresh_token', refresh_token: a.refresh_token, client_id: a.clientId });
    expect(await verifyAccess(`Bearer ${a.access_token}`)).toBeNull();                    // a régi hozzáférési kulcs érvénytelen
    await expect(exchangeToken({ grant_type: 'refresh_token', refresh_token: a.refresh_token })).rejects.toThrow();   // a régi frissítő is
    expect(await verifyAccess(`Bearer ${b.access_token}`)).not.toBeNull();
    await setMcpEnabled(false, dani.id);
    expect(await verifyAccess(`Bearer ${b.access_token}`)).toBeNull();
    await setMcpEnabled(true, dani.id);
    const grants = await listGrants(dani);
    expect(grants).toHaveLength(1);
    await expect(revokeGrant(grants[0].id, mark)).rejects.toThrow();                     // másét csak admin
    await revokeGrant(grants[0].id, dani);
    expect(await verifyAccess(`Bearer ${b.access_token}`)).toBeNull();
    await expect(exchangeToken({ grant_type: 'refresh_token', refresh_token: b.refresh_token })).rejects.toThrow();
  });

  it('inaktivált vagy Olvasóvá tett felhasználó kulcsa nem él', async () => {
    await setMcpEnabled(true, dani.id);
    const m = await connect(mark);
    expect(await verifyAccess(`Bearer ${m.access_token}`)).not.toBeNull();
    await q(`UPDATE users SET role = 'olvaso' WHERE id = $1`, [mark.id]);
    expect(await verifyAccess(`Bearer ${m.access_token}`)).toBeNull();
    await expect(exchangeToken({ grant_type: 'refresh_token', refresh_token: m.refresh_token })).rejects.toThrow();
  });

  it('belépés utáni visszatérés csak a jóváhagyó oldalra', () => {
    expect(safeReturn('/oauth/authorize?client_id=x&state=y')).toBe('/oauth/authorize?client_id=x&state=y');
    for (const v of ['//evil.example', 'https://evil.example', '/oauth/authorize/../../levelek', '/levelek', '/oauth/authorize\\@evil', undefined]) expect(safeReturn(v)).toBeNull();
  });
});

describe('Claude-csatlakozó – eszközök (csak olvasás)', () => {
  it('initialize + tools/list: minden eszköz csak olvas; értesítésre 202; GET 405', async () => {
    await setMcpEnabled(true, dani.id);
    const { access_token } = await connect();
    const init = await (await rpc(access_token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'arctavia-desk' } });
    expect((await rpc(access_token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const list = await (await rpc(access_token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    const names = list.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(['dontesre_varo_levelek', 'feladatok', 'jatek', 'levelek_keresese', 'levelezes', 'mai_attekintes', 'valaszszabalyok']);
    for (const t of list.result.tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    const unknown = await (await rpc(access_token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'level_kuldese', arguments: {} } })).json();
    expect(unknown.error.code).toBe(-32602);
    expect(mcpGET().status).toBe(405);
  });

  it('a számok = a Ma oldal számai; a kulcs kitakarva; semmi nem változik és nem megy ki; minden hívás naplózva', async () => {
    await setMcpEnabled(true, dani.id);
    const { access_token } = await connect(mark);
    const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL ORDER BY last_message_at DESC LIMIT 1`))!;
    await q(`UPDATE mail_messages SET body_text = body_text || E'\\nSteam key: LDR7K-9QX2M-4TZ8P' WHERE id = (SELECT last_message_id FROM mail_threads WHERE id = $1)`, [t.id]);
    const snap = async () => JSON.stringify(await q(`SELECT (SELECT count(*) FROM drafts) d, (SELECT count(*) FROM demo_mailbox WHERE direction = 'out') o, (SELECT count(*) FROM send_jobs) j,
      (SELECT count(*) FROM mail_threads WHERE unread) u, (SELECT count(*) FROM reply_rules) r, (SELECT count(*) FROM todos) t`));
    const before = await snap();
    const k = await kpis();
    // „Rád vár” személyre szólóan (2026-12-28): a kérdező a sajátját kapja, a többi „másnál vár”
    expect((await call(access_token, 'mai_attekintes')).szamok).toMatchObject({ dontesre_var: 0, masnal_var: k.decisions });
    await setWaitingOwners(Object.fromEntries(WAITING_TOPICS.map((x) => [x, mark.id])), dani.id);
    const day = await call(access_token, 'mai_attekintes');
    expect(day.szamok).toMatchObject({ valaszra_varo_levelezes: k.newEmails, uj_pitch_24h: k.newPitches, romlo_uzlet: k.negatives, dontesre_var: k.decisions, masnal_var: 0 });
    const list = await call(access_token, 'dontesre_varo_levelek', { limit: 50 });
    expect(list.osszesen).toBe(k.newEmails);
    expect(list.levelezesek.length).toBeLessThanOrEqual(25);
    expect(list.emberi_dontesre_var).toBe(k.decisions - k.projectDecisions);
    expect(list.levelezesek.every((x: { rad_var: unknown }) => typeof x.rad_var === 'boolean')).toBe(true);
    const one = await call(access_token, 'levelezes', { id: t.id });
    expect(JSON.stringify(one)).not.toContain('LDR7K-9QX2M-4TZ8P');
    expect(JSON.stringify(one)).toContain('[kulcs – csak adminnak látható]');
    await call(access_token, 'levelek_keresese', { kifejezes: '%' });
    await call(access_token, 'feladatok', { nezet: 'csapat' });
    await call(access_token, 'valaszszabalyok');
    expect(await snap()).toBe(before);
    const logged = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'mcp_tool' AND user_id = $1`, [mark.id]);
    expect(logged!.n).toBe(7);
  });

  it('játék: a belső (bizalmas) adat csak adminnak; ismeretlen játéknál nincs kitalált adat', async () => {
    await setMcpEnabled(true, dani.id);
    const g = await createGame({ name: 'Mcp Teszt Játék', origin: 'kezi', developer: 'Teszt Stúdió', platforms: ['Quest'] });
    await addFact(g, { field: 'ár', value: '19.99 USD', kind: 'allitas', sourceType: 'email' });
    await addFact(g, { field: 'belső megjegyzés', value: 'TITKOS-ÁRRÉS-30', kind: 'belso', sourceType: 'belso' });
    const u: McpUser = { id: mark.id, name: 'Márk', role: 'csapattag', grantId: '00000000-0000-0000-0000-000000000000' };
    const asMark = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'jatek', arguments: { nev: 'mcp teszt' } } }, u);
    const m = JSON.parse((asMark as { result: { content: { text: string }[] } }).result.content[0].text);
    expect(m.nev).toBe('Mcp Teszt Játék');
    expect(JSON.stringify(m)).toContain('19.99 USD');
    expect(JSON.stringify(m)).not.toContain('TITKOS-ÁRRÉS-30');
    const asDani = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'jatek', arguments: { nev: 'mcp teszt' } } }, { ...u, id: dani.id, role: 'admin' });
    expect((asDani as { result: { content: { text: string }[] } }).result.content[0].text).toContain('TITKOS-ÁRRÉS-30');
    const none = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'jatek', arguments: { nev: 'Nincs Ilyen Játék' } } }, u);
    expect(JSON.parse((none as { result: { content: { text: string }[] } }).result.content[0].text).hiba).toContain('Nincs');
  });
});
