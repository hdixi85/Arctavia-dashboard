// Arctavia – Meta-eladások: a gépeden, a te belépett böngésződben tölti le a havi jelentést, és csak azt küldi az appnak.
// Nem kerül meg belépést, kétlépcsős kódot vagy ellenőrző kérdést: ha a Meta ilyet kér, megáll, és az app kiírja.
import { isReport } from './zip.js';
const APP = 'https://arctavia-desk.onrender.com';
const META = 'https://developers.meta.com/';
const API = `${APP}/api/ingest/meta-sales`;
const MAX = 10_000_000;
// kattintás, amit soha nem tanulunk meg és nem játszunk vissza (bármi, ami módosítana)
const RISKY = /delete|remove|save|submit|\bpay\b|withdraw|transfer|\bsend\b|edit|update|confirm|accept|agree|create|invite|publish|log ?out|sign ?out|disable|enable/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (k) => chrome.storage.local.get(k).then((x) => x[k]);

const info = async () => ({ version: chrome.runtime.getManifest().version, paired: !!(await store('key')), taught: !!(await store('places'))?.length, issue: (await store('issue')) ?? '' });
// amit az app beállító oldala kiír, ha a betanítás nem sikerült (csak a cím gazdagépe, link és adat nélkül)
const issue = (t) => chrome.storage.local.set({ issue: t });
async function call(method, q = '', body, type) {
  const key = await store('key');
  if (!key) return null;
  const r = await fetch(API + q, { method, body, credentials: 'omit', cache: 'no-store', headers: { authorization: `Bearer ${key}`, ...(type ? { 'content-type': type } : {}) } });
  if (r.status === 401) await chrome.storage.local.remove('key');   // leválasztották
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
}

// ------------------------------------------------------------------ letöltött fájl átvétele
let clicks = null;      // { tabId, url, steps, at } – az utolsó kattintások a Meta oldalán
let job = null;         // futó letöltés: { id, tabId, got, bad }
chrome.downloads.onCreated.addListener((d) => { void take(d); });
async function take(d) {
  const mine = job, click = clicks && Date.now() - clicks.at < 120_000 ? clicks : null;
  if (!mine && !click) return;                       // nem a Meta oldaláról indult: nem foglalkozunk vele
  const url = d.finalUrl || d.url, tabId = mine?.tabId ?? click.tabId;
  const bytes = await read(url, tabId);
  if (!bytes) {
    let host = ''; try { host = new URL(url).host; } catch { /* marad üres */ }
    await issue(`A letöltött fájlt nem tudtam átvenni${host ? ` (innen jött: ${host})` : ''}.`);
    if (mine) mine.bad ??= 'nem_olvashato';
    return;
  }
  if (!(await isReport(bytes))) { if (mine) mine.bad ??= 'hibas_fajl'; return; }
  if (!mine) await learn(click);
  const r = await call('POST', mine ? `?job=${mine.id}` : '', bytes, 'application/octet-stream').catch(() => null);
  if (!mine) return;
  if (!r?.ok) { mine.bad = r?.data?.code ?? 'nem_jott_fajl'; return; }
  mine.got++;
  // amit a bővítmény töltött le, azt a Letöltések mappából el is teszi – a te kézi letöltéseidhez nem nyúl
  for (let i = 0; i < 20; i++) { const [x] = await chrome.downloads.search({ id: d.id }); if (!x || x.state !== 'in_progress') break; await sleep(500); }
  await chrome.downloads.removeFile(d.id).catch(() => null);
  await chrome.downloads.erase({ id: d.id }).catch(() => null);
}
async function read(url, tabId) {
  try {
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', args: [url, MAX], func: async (u, max) => {
        const k = window.__arctaviaFajl, b = k?.url === u ? k.blob : await fetch(u).then((x) => x.blob());
        if (b.size > max) return null;
        const a = new Uint8Array(await b.arrayBuffer()); let s = '';
        for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
        return btoa(s);
      } });
      return r?.result ? Uint8Array.from(atob(r.result), (c) => c.charCodeAt(0)) : null;
    }
    const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!r.ok || Number(r.headers.get('content-length') ?? 0) > MAX) return null;
    const a = new Uint8Array(await r.arrayBuffer());
    return a.length <= MAX ? a : null;
  } catch { return null; }
}
async function learn(c) {
  const steps = c.steps.map(({ sig, index, raw }) => ({ sig, index, dated: raw !== sig }));
  if (!steps.length || steps.some((s) => s.index < 0) || c.steps.some((s) => RISKY.test(s.raw))) return issue('A letöltés gombjait nem tudtam biztonságosan megtanulni. Frissítsd a Meta oldalát, és csak a letöltéshez kellő gombokat nyomd meg.');
  const places = ((await store('places')) ?? []).filter((p) => p.url !== c.url);
  await chrome.storage.local.set({ places: [...places, { url: c.url, steps }].slice(-5), issue: '' });
  await call('GET', `?v=${chrome.runtime.getManifest().version}&t=1&csak=1`).catch(() => null);
}

// ------------------------------------------------------------------ feladat
let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);   // hosszabb letöltés közben ne altassa el a böngésző
  try {
    if (!(await store('key'))) return;
    const i = await info();
    const r = await call('GET', `?v=${i.version}&t=${i.taught ? 1 : 0}`);
    if (r?.data?.job) await work(r.data.job);
  } catch { /* nincs net / alszik a szerver: egy perc múlva újra */ } finally { clearInterval(awake); busy = false; job = null; }
}
async function work(j) {
  const places = (await store('places')) ?? [];
  let code = places.length ? null : 'nincs_tanitva';
  for (const p of places) code = (await visit(j, p, 0)) ?? code;
  if (j.prev && code !== 'belepes') for (const p of places) await visit(j, p, 1);   // hónap eleje: az előző hónap utolsó napjai is kellenek (1-jén a folyó hónapé még üres lehet)
  await call('PUT', '', JSON.stringify({ job: j.id, code }), 'application/json');
}
async function visit(j, place, back) {
  const tab = await chrome.tabs.create({ url: place.url, active: false });
  let keep = false;
  try {
    job = { id: j.id, tabId: tab.id, got: 0, bad: null };
    let t = tab;
    for (let i = 0; i < 45; i++) { await sleep(1000); t = await chrome.tabs.get(tab.id); if (t.status === 'complete' && i > 1) break; }
    if (!t.url?.startsWith(META)) { keep = j.user; return 'belepes'; }
    const steps = place.steps.map((s) => ({ ...s }));
    if (back) { const i = steps.findLastIndex((s) => s.dated); steps[i < 0 ? steps.length - 1 : i].index += back; }
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'jatszd', steps }).catch(() => null);
    if (!r?.ok) {
      const now = await chrome.tabs.get(tab.id).catch(() => null);
      if (now && !now.url?.startsWith(META)) { keep = j.user; return 'belepes'; }
      return 'nem_talalom';
    }
    for (let i = 0, bad = 0; i < 90 && !job.got && bad < 10; i++) { if (job.bad) bad++; await sleep(1000); await chrome.tabs.get(tab.id); }
    return job.got ? null : job.bad ?? 'nem_jott_fajl';
  } catch { return 'nem_jott_fajl'; } finally {
    job = null;
    if (keep) await chrome.tabs.update(tab.id, { active: true }).catch(() => null);
    else await chrome.tabs.remove(tab.id).catch(() => null);
  }
}

chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (m?.type === 'katt' && s.tab?.id !== undefined && s.url?.startsWith(META) && s.tab.id !== job?.tabId) { clicks = { tabId: s.tab.id, url: m.url, steps: m.steps, at: Date.now() }; return; }
  if (!s.url?.startsWith(APP + '/')) return;
  (async () => {
    if (m.type === 'par' && /^mu_[A-Za-z0-9_-]{43}$/.test(m.key ?? '')) { await chrome.storage.local.set({ key: m.key }); await call('GET', `?v=${chrome.runtime.getManifest().version}&csak=1`).catch(() => null); }
    if (m.type === 'indul') void run();
    reply(await info());
  })();
  return true;
});
const alarm = () => chrome.alarms.create('nezd', { periodInMinutes: 1 });
chrome.runtime.onInstalled.addListener(alarm);
chrome.runtime.onStartup.addListener(alarm);
chrome.alarms.onAlarm.addListener(() => { void run(); });
