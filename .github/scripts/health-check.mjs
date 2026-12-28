// Az éles oldal ellenőrzése a GitHubról (kulcs nélkül, csak a nyilvános /api/health végpont).
//   node health-check.mjs deploy <commit>   – megvárja, hogy a web ÉS a worker is ezt a változatot futtassa (alapból 20 perc)
//   node health-check.mjs uptime            – él-e az oldal és a háttérfeldolgozó (3 próba, hogy egy pillanatnyi hiba ne riasszon)
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Melyik rész nem a várt változatot futtatja; üres = kész. */
export function deployMissing(h, sha) {
  const want = sha.slice(0, 7).toLowerCase();
  const out = [];
  if (!h?.ok) return ['az oldal nem válaszol'];
  if (h.version !== want) out.push(`a weboldal (most: ${h.version ?? 'ismeretlen'})`);
  if (h.worker?.version !== want) out.push(`a háttérfeldolgozó (most: ${h.worker?.version ?? 'ismeretlen'})`);
  return out;
}
export function uptimeProblems(h) {
  if (!h?.ok) return ['az oldal vagy az adatbázis nem válaszol'];
  return h.worker?.fresh ? [] : ['a háttérfeldolgozó nem jelentkezik (levelek, emlékeztetők állnak)'];
}
async function getHealth(url) {
  try { const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(20_000) }); return await r.json(); } catch { return null; }
}
/** Addig kérdez, amíg a `problems` üres nem lesz, vagy lejár az idő; az utolsó gondokat adja vissza. */
export async function waitFor(problems, { get, tries, waitMs, sleep = (n) => new Promise((r) => setTimeout(r, n)) }) {
  let last = [];
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(waitMs);
    last = problems(await get());
    if (!last.length) return [];
  }
  return last;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, sha = ''] = process.argv.slice(2);
  const get = () => getHealth(process.env.APP_URL ?? 'https://arctavia-desk.onrender.com');
  if (mode === 'deploy' && !/^[0-9a-f]{7,40}$/i.test(sha)) { console.error('Hiányzik a commit.'); process.exit(2); }
  const bad = mode === 'deploy' ? await waitFor((h) => deployMissing(h, sha), { get, tries: 40, waitMs: 30_000 }) : await waitFor(uptimeProblems, { get, tries: 3, waitMs: 60_000 });
  const text = !bad.length ? 'Rendben.' : mode === 'deploy' ? `20 perc után sem az új változat (${sha.slice(0, 7)}) fut itt: ${bad.join('; ')}.` : `Gond: ${bad.join('; ')}.`;
  console.log(text);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `text=${text}\n`);
  process.exit(bad.length ? 1 : 0);
}
