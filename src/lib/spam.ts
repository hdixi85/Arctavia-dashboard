import { q, q1 } from './db';
import { runSpamCheck } from './ai/index';
import { audit } from './audit';
import { normEmail } from './email';
import { ConflictError } from './errors';
import { mailProvider } from './mail';
import type { SpamItem } from './mail/types';
import { pushToAll } from './push';

/**
 * A Gmail Spam mappájának átnézése: ami valószínűleg valódi, nekünk szóló levél (pl. játék-pitch, futó beszélgetés),
 * azt jelezzük. Áthelyezni csak kézzel lehet („Nem spam”) – adathalász levelet így nem hozunk be véletlenül.
 */
const SCAN_EVERY_MIN = 30;
const own = () => normEmail(process.env.MAIL_FROM_ADDRESS || 'info@arctavia.games');

export type SpamCandidate = { id: string; from_addr: string; from_name: string; subject: string; snippet: string; sent_at: string | null; reason: string; found_at: string };

/** Előszűrés AI nélkül: tömeges levél és a nem nekünk címzett levél kiesik; akivel már leveleztünk, az mindig jelölt. */
export async function prefilter(items: SpamItem[]): Promise<{ item: SpamItem; known: boolean }[]> {
  const me = own();
  const known = new Set((await q<{ a: string }>(`SELECT DISTINCT lower(from_addr) AS a FROM mail_messages WHERE direction = 'in' UNION SELECT DISTINCT lower(unnest(to_addrs)) FROM mail_messages WHERE direction = 'out'`)).map((r) => r.a));
  return items
    .filter((i) => known.has(i.from) || (!i.bulk && [...i.to, ...i.cc].map(normEmail).includes(me)))
    .map((item) => ({ item, known: known.has(item.from) }));
}

export async function scanSpam(opts: { force?: boolean; days?: number } = {}): Promise<{ checked: number; flagged: number } | null> {
  const p = mailProvider();
  if (!p.fetchSpam) return null;
  if (!opts.force) {
    const last = await q1<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'spam.last_scan'`);
    if (last && Date.now() - new Date(String(last.value)).getTime() < SCAN_EVERY_MIN * 60_000) return null;
  }
  await q(`INSERT INTO app_settings (key, value) VALUES ('spam.last_scan', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(new Date().toISOString())]);
  const all = await p.fetchSpam(opts.days ?? 14);
  const seen = new Set((await q<{ provider_thread_id: string }>(`SELECT provider_thread_id FROM spam_candidates WHERE provider = $1`, [p.name])).map((r) => r.provider_thread_id));
  const fresh = all.filter((i) => !seen.has(i.providerThreadId));
  const cands = await prefilter(fresh);
  let flagged = 0;
  // a kiszűrteket is megjegyezzük (legit=false), hogy ne nézzük át újra
  for (const i of fresh.filter((f) => !cands.some((c) => c.item.providerThreadId === f.providerThreadId))) {
    await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,false,'Tömeges vagy nem nekünk címzett levél.') ON CONFLICT DO NOTHING`,
      [p.name, i.providerThreadId, i.from, i.fromName, i.subject.slice(0, 300), i.bodyText.replace(/\s+/g, ' ').slice(0, 300), i.sentAt]);
  }
  for (let k = 0; k < cands.length; k += 10) {
    const batch = cands.slice(k, k + 10);
    const r = await runSpamCheck(batch.map(({ item }) => ({ id: item.providerThreadId, from: item.from, subject: item.subject, body: item.bodyText, attachments: item.attachments })));
    if (!r) continue;                       // AI-hiba: a következő körben újra próbáljuk (nem jegyezzük meg)
    for (const { item, known } of batch) {
      const v = r.items.find((x) => x.id === item.providerThreadId);
      if (!v) continue;
      const legit = v.legit;
      const reason = (known && legit ? 'Korábban már leveleztünk ezzel a címmel. ' : '') + v.reason;
      await q(`INSERT INTO spam_candidates (provider, provider_thread_id, from_addr, from_name, subject, snippet, sent_at, legit, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
        [p.name, item.providerThreadId, item.from, item.fromName, item.subject.slice(0, 300), item.bodyText.replace(/\s+/g, ' ').slice(0, 300), item.sentAt, legit, reason.slice(0, 400)]);
      if (legit) flagged++;
    }
  }
  if (flagged) {
    await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/levelek?f=spam' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['Lehet fontos levél a spamben', `${flagged} levél valószínűleg nem spam – nézd át.`]).catch(() => {});
    await pushToAll({ title: 'Lehet fontos levél a spamben', body: `${flagged} levél valószínűleg nem spam.`, url: '/levelek?f=spam' }).catch(() => {});
  }
  return { checked: fresh.length, flagged };
}

export async function openSpamCandidates(): Promise<SpamCandidate[]> {
  return q<SpamCandidate>(`SELECT id, from_addr, from_name, subject, snippet, sent_at, reason, found_at FROM spam_candidates WHERE status = 'uj' AND legit ORDER BY sent_at DESC NULLS LAST LIMIT 50`);
}

/** „Nem spam” → vissza a Beérkezőbe (a következő szinkron behozza), vagy „Valóban spam” → eltűnik a listából. */
export async function decideSpam(id: string, rescue: boolean, userId: string): Promise<void> {
  const c = await q1<{ provider_thread_id: string; status: string }>(`SELECT provider_thread_id, status FROM spam_candidates WHERE id = $1`, [id]);
  if (!c) throw new ConflictError('NOT_FOUND', 'Nincs ilyen levél.');
  if (c.status !== 'uj') return;
  if (rescue) {
    const p = mailProvider();
    if (!p.rescueSpam) throw new ConflictError('NO_SUPPORT', 'Ez a postafiók nem támogatja.');
    try { await p.rescueSpam(c.provider_thread_id); } catch (e) { throw new ConflictError('PROVIDER', (e as Error).message); }
  }
  await q(`UPDATE spam_candidates SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, rescue ? 'kimentve' : 'spam', userId]);
  await audit({ userId, action: rescue ? 'spam_rescued' : 'spam_confirmed', entityType: 'spam', entityId: id });
}
