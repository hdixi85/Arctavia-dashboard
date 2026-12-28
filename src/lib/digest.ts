import { q, q1 } from './db';
import { shownScore } from './ps-subs';
import { audit } from './audit';
import { isValidEmail, normEmail } from './email';
import { ConflictError } from './errors';
import type { Evaluation } from './evaluation';
import { counts } from './inbox';
import { detectKeys, type GameKey } from './keys';
import { mailProvider } from './mail';
import { baseUrl } from './mail/gmail-oauth';
import { teamAttendees } from './meetings';
import { pushToAll } from './push';
import { getSendConfig } from './settings';
import { budapestDay } from './time';
import { budapestParts } from './tz';

/**
 * Napi csapat-összefoglaló (magyarul) Márknak ÉS az info@ címre. Determinisztikus sablon a már ellenőrzött adatokból
 * (értékelés, store-adat, levelek, deckek) – az AI itt nem ír új szöveget. Csak TERVEZET készül automatikusan;
 * kimenni kizárólag a felhasználó kifejezett jóváhagyásával („Küldés” + megerősítés) megy.
 */
import { DIGEST_SUBJECT_PREFIX } from './digest-util';
export { DIGEST_SUBJECT_PREFIX, isOwnDigestThread } from './digest-util';

export type DigestItem = {
  threadId: string; projectId: string | null; name: string; platforms: string[]; genre: string; score: number | null; certainty: string;
  /** Publisher Score (Dani 2026-12-16: a régi szabályalapú pontszám helyett ez szerepel) */
  ps?: { scoreMin: number; scoreMax: number; prescreen: string; trust: number } | null;
  priority: string; description: string; devStatus: string; fundingNeed: string; releaseDate: string;
  metrics: { label: string; value: string; kind: string }[]; links: { label: string; url: string }[];
  decks: { name: string; pages: number | null; status: string }[]; keys: { platform: GameKey['platform'] }[]; nextStep: string; questions: string[];
};
export type DigestRow = { id: string; day: string; subject: string; body: string; recipients: string[]; items: DigestItem[]; since: string;
  status: 'tervezet' | 'elkuldve'; edited: boolean; created_at: string; updated_at: string; sent_at: string | null; sent_by: string | null };

const KIND = { teny: 'TÉNY', allitas: 'ÁLLÍTÁS', becsles: 'BECSLÉS' } as Record<string, string>;
const TESTABLE = new Set(['Build', 'itch.io']);

/** Tesztelési prioritás: pontszám + van-e kipróbálható build vagy kulcs (szabályalapú, nem AI). */
export function testPriority(score: number | null, canTest: boolean): string {
  if (score === null) return 'nincs elég adat';
  if (canTest && score >= 70) return 'MAGAS – most érdemes kipróbálni';
  if (canTest && score >= 50) return 'közepes – ha van idő, nézzük meg';
  if (!canTest && score >= 60) return 'kérjünk buildet vagy kulcsot';
  return 'alacsony';
}

export async function digestRecipients(): Promise<string[]> {
  const cfg = await getSendConfig();
  return [...new Set([...teamAttendees(), normEmail(cfg.fromAddress)].filter(isValidEmail))];
}

async function lastSentAt(): Promise<Date | null> {
  const r = await q1<{ t: Date | null }>(`SELECT max(sent_at) AS t FROM team_digests WHERE status = 'elkuldve'`);
  return r?.t ? new Date(r.t) : null;
}

/** Az összefoglaló tartalma: a `since` óta új vagy frissült játékértékelések + romló dealek + várakozó levelek. */
export async function collectItems(since: Date): Promise<DigestItem[]> {
  const rows = await q<{ thread_id: string; project_id: string | null; data: Evaluation; score: number | null; certainty: string; summary: { open?: string[] } | null }>(`
    SELECT e.thread_id, t.project_id, e.data, e.score, e.certainty, t.summary
    FROM game_evaluations e JOIN mail_threads t ON t.id = e.thread_id LEFT JOIN projects p ON p.id = t.project_id
    LEFT JOIN LATERAL (SELECT s.score_min, s.score_max FROM publisher_scores s WHERE s.thread_id = e.thread_id ORDER BY s.created_at DESC LIMIT 1) ps ON true
    WHERE e.updated_at > $1 AND t.hidden_at IS NULL AND t.state <> 'nem_igenyel'
      AND (p.id IS NULL OR (p.deleted_at IS NULL AND p.status = 'aktiv'))
    ORDER BY (ps.score_min + ps.score_max) DESC NULLS LAST, e.updated_at DESC LIMIT 15`, [since]);
  const items: DigestItem[] = [];
  const psMap = await (await import('./publisher-score')).psBriefs(rows.map((r) => r.thread_id));
  for (const r of rows) {
    const ps = psMap.get(r.thread_id) ?? null;
    const msgs = await q<{ body_text: string }>(`SELECT body_text FROM mail_messages WHERE thread_id = $1 AND direction = 'in' ORDER BY sent_at`, [r.thread_id]);
    const keys: GameKey[] = [];
    for (const m of msgs) for (const k of detectKeys(m.body_text)) if (!keys.some((x) => x.code === k.code)) keys.push(k);
    const decks = await q<{ name: string; pages: number | null; status: string }>(
      `SELECT x.name, x.pages, x.status FROM attachment_texts x JOIN mail_messages m ON m.id = x.message_id WHERE m.thread_id = $1 ORDER BY x.created_at`, [r.thread_id]);
    const d = r.data, links = d.links ?? [];
    const canTest = keys.length > 0 || links.some((l) => TESTABLE.has(l.label));
    items.push({
      threadId: r.thread_id, projectId: r.project_id, name: d.gameName || 'Névtelen játék', platforms: d.platforms ?? [], genre: d.genre ?? '',
      // a tesztelési prioritás a kijelzett egy számból (várható pont – Dani 2026-12-16); előszűrésen elbukott játék alacsony
      score: ps ? shownScore(ps.scoreMin, ps.scoreMax) : null, ps: ps ? { scoreMin: ps.scoreMin, scoreMax: ps.scoreMax, prescreen: ps.prescreen, trust: ps.trust } : null, certainty: r.certainty,
      priority: ps?.prescreen === 'nem_ment_at' ? 'alacsony' : testPriority(ps ? shownScore(ps.scoreMin, ps.scoreMax) : null, canTest), description: d.description ?? '', devStatus: d.devStatus ?? '',
      fundingNeed: d.fundingNeed ?? '', releaseDate: d.releaseDate ?? '', metrics: (d.metrics ?? []).map((m) => ({ label: m.label, value: m.value, kind: m.kind })),
      links, decks, keys: keys.map((k) => ({ platform: k.platform })), nextStep: d.nextStep ?? '', questions: (r.summary?.open ?? []).slice(0, 2),
    });
  }
  return items;
}

const nz = (s: string | undefined | null) => (s && s.trim() && s.trim().toLowerCase() !== 'nincs adat' ? s.trim() : '');

export function renderBody(day: string, since: Date, items: DigestItem[], extra: { waiting: number; deals: { name: string; issue: string }[] }, appUrl: string): string {
  const fmt = (d: Date) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  const dayTxt = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'long' }).format(new Date(day + 'T12:00:00Z'));
  const out: string[] = ['Sziasztok!', '', `Csapat-összefoglaló – ${dayTxt} (${fmt(since)} óta)`,
    `Röviden: ${items.length} új/frissült játék · ${extra.waiting} levél vár válaszra${extra.deals.length ? ` · ${extra.deals.length} romló deal` : ''}`, ''];
  if (!items.length) out.push('Nincs új vagy frissült játékmegkeresés az előző összefoglaló óta.', '');
  else {
    out.push('ÚJ / FRISSÜLT JÁTÉKOK (Publisher Score szerint)', '');
    items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    items.forEach((it, i) => {
      const pre = { atment: 'átment', nem_ment_at: 'nem ment át', adat_kell: 'adat kell' } as Record<string, string>;
      const L: string[] = [`${i + 1}) ${it.name} – ${it.ps ? `Publisher Score ${it.score}/100 (első szűrés: ${pre[it.ps.prescreen] ?? it.ps.prescreen}, adatbizalom ${it.ps.trust}/100)` : 'Publisher Score: még nincs'}`];
      const pg = [it.platforms.length ? `Platform: ${it.platforms.join(', ')}` : '', nz(it.genre) ? `Műfaj: ${it.genre}` : ''].filter(Boolean).join(' · ');
      if (pg) L.push(pg);
      L.push(`Tesztelési prioritás: ${it.priority}`);
      if (nz(it.description)) L.push(`Röviden: ${it.description}`);
      const st = [nz(it.devStatus) ? `Készültség: ${it.devStatus}` : '', nz(it.releaseDate) ? `Megjelenés: ${it.releaseDate}` : ''].filter(Boolean).join(' · ');
      if (st) L.push(st);
      if (nz(it.fundingNeed)) L.push(`Finanszírozás (csak info): ${it.fundingNeed}`);
      if (it.metrics.length) L.push(`Számok: ${it.metrics.map((m) => `${m.label}: ${m.value} [${KIND[m.kind] ?? m.kind}]`).join(' · ')}`);
      if (it.links.length) L.push('Linkek:', ...it.links.map((l) => `   - ${l.label}: ${l.url}`));
      const decks = it.decks.filter((d) => d.status === 'kesz');
      if (decks.length) L.push(`Pitch deck feldolgozva: ${decks.map((d) => `${d.name}${d.pages ? ` (${d.pages} oldal)` : ''}`).join(', ')}`);
      if (it.keys.length) L.push(`Tesztkulcs érkezett: ${it.keys.length} db (${[...new Set(it.keys.map((k) => k.platform))].join(', ')}) – a kód csak az appban, adminnak látható`);
      if (nz(it.nextStep)) L.push(`Teendő: ${it.nextStep}`);
      for (const qn of it.questions) L.push(`Nyitott kérdés: ${qn}`);
      L.push(`Az appban: ${appUrl}/levelek/${it.threadId}`);
      out.push(L.map((l, j) => (j === 0 || l.startsWith('   ') ? l : '   ' + l)).join('\n'), '');
    });
  }
  if (extra.deals.length) out.push('FIGYELMEZTETÉS – ROMLÓ DEALEK', ...extra.deals.map((d) => `- ${d.name}${d.issue ? `: ${d.issue}` : ''}`), '');
  const todos = items.filter((it) => nz(it.nextStep));
  if (todos.length) out.push('TEENDŐK', ...todos.map((it) => `- ${it.name}: ${it.nextStep}`), '');
  out.push('—', 'Az Arctavia Desk állította össze a levelekből, a csatolt pitch deckekből és a store-adatokból. A pontszám tájékoztató.',
    'Jelölés: TÉNY = store-adat · ÁLLÍTÁS = a fejlesztő írta (levél/deck) · BECSLÉS = AI-becslés.');
  return out.join('\n');
}

export async function buildDigest(now = new Date()): Promise<{ day: string; subject: string; body: string; items: DigestItem[]; since: Date; recipients: string[] }> {
  const last = await lastSentAt();
  const weekAgo = new Date(now.getTime() - 7 * 86400_000);
  const since = last && last > weekAgo ? last : weekAgo;
  const day = budapestDay(now);
  const items = await collectItems(since);
  const c = await counts();
  const deals = await q<{ name: string; issue: string }>(`SELECT name, coalesce(deal_issue, '') AS issue FROM projects
    WHERE deleted_at IS NULL AND status = 'aktiv' AND deal_health = 'romlik' ORDER BY deal_flagged_at DESC NULLS LAST LIMIT 10`);
  const dayTxt = new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', dateStyle: 'long' }).format(new Date(day + 'T12:00:00Z'));
  return { day, subject: `${DIGEST_SUBJECT_PREFIX} – ${dayTxt}`, body: renderBody(day, since, items, { waiting: Number(c.dontes ?? 0), deals }, baseUrl()), items, since, recipients: await digestRecipients() };
}

/** Az aktuális (még el nem küldött) tervezet, ha van. */
export async function currentDigest(): Promise<DigestRow | null> {
  return q1<DigestRow>(`SELECT * FROM team_digests WHERE status = 'tervezet' ORDER BY created_at DESC LIMIT 1`);
}
export async function recentDigests(limit = 5): Promise<DigestRow[]> {
  return q<DigestRow>(`SELECT * FROM team_digests WHERE status = 'elkuldve' ORDER BY sent_at DESC LIMIT $1`, [limit]);
}

/** Tervezet készítése / frissítése (felülírja a kézi szerkesztést is – a felület ezt megerősítteti). Nem küld semmit. */
export async function refreshDigest(userId: string | null, now = new Date()): Promise<DigestRow> {
  const d = await buildDigest(now);
  const cur = await currentDigest();
  const row = cur
    ? await q1<DigestRow>(`UPDATE team_digests SET day = $2, subject = $3, body = $4, recipients = $5, items = $6, since = $7, edited = false, updated_at = now()
        WHERE id = $1 AND status = 'tervezet' RETURNING *`, [cur.id, d.day, d.subject, d.body, d.recipients, JSON.stringify(d.items), d.since])
    : await q1<DigestRow>(`INSERT INTO team_digests (day, subject, body, recipients, items, since) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [d.day, d.subject, d.body, d.recipients, JSON.stringify(d.items), d.since]);
  if (!row) throw new ConflictError('DIGEST_GONE', 'Az összefoglaló közben elment; frissíts.');
  await audit({ userId, action: 'digest_prepared', entityType: 'digest', entityId: row.id, details: { items: d.items.length } });
  return row;
}

export async function saveDigestBody(id: string, body: string, userId: string): Promise<DigestRow> {
  const row = await q1<DigestRow>(`UPDATE team_digests SET body = $2, edited = true, updated_at = now() WHERE id = $1 AND status = 'tervezet' RETURNING *`, [id, body.slice(0, 50_000)]);
  if (!row) throw new ConflictError('DIGEST_SENT', 'Ez az összefoglaló már elment vagy nem létezik.');
  await audit({ userId, action: 'digest_edited', entityType: 'digest', entityId: id });
  return row;
}

/**
 * Küldés CSAK kifejezett felhasználói jóváhagyással (a végpont bejelentkezett felhasználót és megerősítést kér).
 * Kettős küldés ellen: előbb atomikusan „elküldve” állapotba tesszük; ha a küldés hibázik, visszaállítjuk tervezetre.
 */
export async function sendDigest(id: string, body: string | null, userId: string): Promise<DigestRow> {
  const recipients = await digestRecipients();
  if (!recipients.length) throw new ConflictError('NO_RECIPIENTS', 'Nincs érvényes címzett (Márk / info@).');
  const cfg = await getSendConfig();
  if (!isValidEmail(cfg.fromAddress)) throw new ConflictError('FROM_INVALID', 'Érvénytelen feladói cím.');
  const row = await q1<DigestRow>(`UPDATE team_digests SET status = 'elkuldve', sent_at = now(), sent_by = $2, recipients = $3, body = coalesce($4, body),
      edited = edited OR $4 IS NOT NULL, updated_at = now() WHERE id = $1 AND status = 'tervezet' RETURNING *`, [id, userId, recipients, body === null ? null : body.slice(0, 50_000)]);
  if (!row) throw new ConflictError('DIGEST_SENT', 'Ez az összefoglaló már elment vagy nem létezik.');
  try {
    const r = await mailProvider().send({
      providerThreadId: '', inReplyTo: { providerMessageId: '', rfc822MessageId: null },
      from: normEmail(cfg.fromAddress), to: recipients, cc: [], bcc: [], subject: row.subject, body: row.body, marker: 'digest-' + row.id,
    });
    await q(`UPDATE team_digests SET provider_thread_id = $2 WHERE id = $1`, [row.id, r.providerThreadId || null]);
  } catch (e) {
    await q(`UPDATE team_digests SET status = 'tervezet', sent_at = NULL, sent_by = NULL WHERE id = $1`, [row.id]);
    throw e;
  }
  await audit({ userId, action: 'digest_sent', entityType: 'digest', entityId: row.id, details: { to: recipients, items: row.items.length } });
  return { ...row };
}

/** Worker: munkanapokon a megadott időpont után egyszer TERVEZETET készít és értesít. Soha nem küld e-mailt. */
export async function digestAuto(now = new Date(), at = process.env.DIGEST_TIME ?? '08:45'): Promise<boolean> {
  const p = budapestParts(now);
  if (p.wd === 0 || p.wd === 6) return false;
  const [h, m] = at.split(':').map(Number);
  if (p.h * 60 + p.mi < h * 60 + m) return false;
  const day = budapestDay(now);
  const got = await q1<{ ok: boolean }>(`INSERT INTO app_settings (key, value) VALUES ('digest.auto_day', $1)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now() WHERE app_settings.value IS DISTINCT FROM EXCLUDED.value RETURNING true AS ok`, [JSON.stringify(day)]);
  if (!got) return false;                     // ma már készült (vagy párhuzamos futás)
  const cur = await currentDigest();
  const row = cur?.edited ? cur : await refreshDigest(null, now);   // kézzel szerkesztett tervezetet nem írunk felül
  if (!row.items.length) return true;          // nincs új játék: tervezet van, de nem zavarunk értesítéssel
  const body = `${row.items.length} játék – nézd át, és ha jó, küldd el Márknak és az info@ címre.`;
  await q(`INSERT INTO notifications (user_id, title, body, url) SELECT id, $1, $2, '/ma/osszefoglalo' FROM users WHERE active AND role IN ('admin', 'csapattag')`, ['Csapat-összefoglaló jóváhagyásra vár', body]);
  await pushToAll({ title: 'Csapat-összefoglaló jóváhagyásra vár', body, url: '/ma/osszefoglalo' });
  return true;
}
