import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import '../scripts/env';
import { closePool, pool, q, q1 } from '@/lib/db';
import { ingestNegative, ingestRecap, pendingNegatives, pendingRecaps, unknownFigures } from '@/lib/chat-review';
import { syncInbox } from '@/lib/inbox';
import { pendingForChat } from '@/lib/ingest';
import { KPI_KINDS, NEWS_KINDS, TODO_KINDS, negativeLabel } from '@/lib/kpi-info';
import { humanDecisions } from '@/lib/decisions';
import { items, kpiList, kpis, negatives, readyDrafts, unreadBreakdown } from '@/lib/overview';
import { resetSendAsCache } from '@/lib/send';
import { migrate } from '../scripts/migrate';
import { seed } from '../scripts/seed';

describe('tiszta függvények', () => {
  it('negatív címke: chat-címke > idézet kulcsszava > általános', () => {
    expect(negativeLabel({ label: 'rövidebb határidő', issue: 'x', quote: 'exclusive' })).toBe('rövidebb határidő');
    expect(negativeLabel({ issue: 'A partner…', quote: 'We would need exclusivity on Quest.' })).toBe('kizárólagosság');
    expect(negativeLabel({ issue: 'A partner…', quote: 'Our budget was cut this quarter.' })).toBe('keretcsökkentés');
    expect(negativeLabel({ issue: 'A partner…', quote: 'We need to lower the revenue share.' })).toBe('kisebb részesedés');
    expect(negativeLabel({ issue: 'A partner…', quote: 'Could you reduce your fee?' })).toBe('alacsonyabb díj');
    expect(negativeLabel({ issue: 'A partner…', quote: 'We can only offer a smaller advance.' })).toBe('kevesebbet ajánl');
    expect(negativeLabel({ issue: 'A partner…', quote: 'It would be unpaid.' })).toBe('díjazás nélkül');
    expect(negativeLabel({ issue: 'A partner…', quote: 'Something else.' })).toBe('romló feltétel');
    expect(negativeLabel({ issue: 'AI-követés: Lezárt – a partner visszalépett.' })).toBe('visszalépett');
    expect(negativeLabel({ issue: 'AI-követés: Elvetett – mi jeleztük, hogy nem folytatjuk.' })).toBe('mi elutasítottuk');
  });
  it('kitalált szám: csak a levelekben szereplő szám maradhat', () => {
    const src = ['We offer 12 000 EUR and a 30% share, build 1.2 due on 2026-12-20.'];
    expect(unknownFigures('Ajánlat: 12 000 EUR, 30% részesedés.', src)).toEqual([]);
    expect(unknownFigures('Az 1.2-es build dec. 20-án jön.', src)).toEqual([]);
    expect(unknownFigures('Ajánlat: 15 000 EUR.', src)).toEqual(['15 000']);
    expect(unknownFigures('Három levél, nincs szám.', src)).toEqual([]);
    expect(unknownFigures('45% részesedés', src)).toEqual(['45']);
  });
});

beforeEach(async () => {
  await pool().query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await seed(false);
  resetSendAsCache();
});
afterAll(closePool);

let seq = 0;
/** Levelezés n levéllel (felváltva partner / mi), a végén a partner levele. */
async function thread(subject: string, n: number, body = (i: number) => `Message ${i} about the build.`) {
  const th = `kpi-${Date.now()}-${seq++}`;
  for (let i = 0; i < n; i++) {
    const out = (n - 1 - i) % 2 === 1;
    const id = `${th}-${i}`;
    await q(`INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
             VALUES ($1,$2,$3,$4,$5,$6,'{}',$7,$8,'[]',$9, now() - ($10 || ' minutes')::interval)`,
      [id, th, out ? 'out' : 'in', out ? 'info@arctavia.games' : 'lena@studio.example', out ? 'Arctavia' : 'Lena', out ? '{lena@studio.example}' : '{info@arctavia.games}', subject, body(i),
        JSON.stringify({ 'Message-ID': `<${id}@demo.example>` }), String((n - i) * 10)]);
  }
  await syncInbox();
  const t = (await q1<{ id: string }>(`SELECT id FROM mail_threads WHERE provider_thread_id = $1`, [th]))!;
  await q(`UPDATE mail_threads SET state = 'valaszra_var', category = 'normal', hidden_at = NULL WHERE id = $1`, [t.id]);
  return { id: t.id, th };
}

async function romlik(name: string, quote: string) {
  const p = (await q1<{ id: string }>(`INSERT INTO projects (name, partner, kind, status, deal_health, deal_issue, deal_quote, deal_flagged_at)
     VALUES ($1, 'Partner', 'futo', 'aktiv', 'romlik', 'A partner a korábbinál kedvezőtlenebb feltételt kér.', $2, now()) RETURNING id`, [name, quote]))!;
  await q(`INSERT INTO project_decisions (project_id, title, source) VALUES ($1, 'Elfogadjuk az új feltételt, vagy tartjuk a korábbit?', 'ai')`, [p.id]);
  return p.id;
}

describe('csempe = lista (ugyanaz a lekérdezés)', () => {
  it('„rád vár”: csak az a projekt-döntés számít, amelyben nálunk kell dönteni (Dani 2026-12-27)', async () => {
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, partner, kind, status) VALUES ('Frost Döntés', 'Partner', 'futo', 'aktiv') RETURNING id`))!.id;
    const before = await kpis();
    for (const side of ['nalunk', 'naluk', 'kulso']) await q(`INSERT INTO project_decisions (project_id, title, side) VALUES ($1, $2, $2)`, [p, side]);
    const after = await kpis();
    expect([after.projectDecisions - before.projectDecisions, after.decisions - before.decisions]).toEqual([1, 1]);
    expect((await kpiList('dontes')).filter((r) => r.title === 'Frost Döntés').map((r) => r.sub)).toEqual(['nalunk']);
    await q(`DELETE FROM projects WHERE id = $1`, [p]);
  });

  it('minden csempe száma pontosan annyi, ahány sor a listájában van', async () => {
    await romlik('Frost Hollow', 'We would need exclusivity.');
    const del = await romlik('Törölt projekt', 'unpaid');
    await q(`INSERT INTO project_events (project_id, kind, text) VALUES ($1, 'allapot', 'AI-követés: Lezárt – a partner visszalépett.\nIdézet: „We signed with another publisher.”')`, [del]);
    await q(`UPDATE projects SET deleted_at = now() WHERE id = $1`, [del]);         // törölt projekt se a számban, se a listában
    const k = await kpis();
    const byKind = { valaszra: k.newEmails, jatek: k.newPitches, projekt: k.projectUpdates, lehetoseg: k.opportunities, negativ: k.negatives, dontes: k.decisions, claude: k.claude };
    for (const kind of KPI_KINDS) expect((await kpiList(kind)).length, kind).toBe(byKind[kind]);
    expect(k.newEmails).toBeGreaterThan(0);
    expect(k.negatives).toBe(1);
    expect(k.decisions).toBeGreaterThanOrEqual(1);
    const neg = await kpiList('negativ');
    expect(neg[0]).toMatchObject({ title: 'Frost Hollow', type: 'projekt' });
    expect(neg[0].sub).toMatch(/^kizárólagosság – /);
    expect(neg[0].href).toBe(`/projektek/${neg[0].id}`);
  });

  it('teendő-csempék (Dani 2026-12-22): egy levelezés csak egyben van; rád vár + a Claude intézi = minden válaszra váró + saját emlékeztető', async () => {
    const vv = await q<{ id: string }>(`SELECT id FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL ORDER BY last_message_at DESC`);
    // egy levélnél a Claude még dolgozik, és egy projekthez kötött, friss levelezésnek nincs teendője
    await q(`UPDATE drafts SET status = 'elavult' WHERE thread_id = $1 AND status = 'aktiv'`, [vv[0].id]);
    const p = (await q1<{ id: string }>(`INSERT INTO projects (name, partner, kind, status) VALUES ('Hír projekt', 'P', 'futo', 'aktiv') RETURNING id`))!;
    const news = await thread('Csak hír', 1);
    await q(`UPDATE drafts SET status = 'elavult' WHERE thread_id = $1`, [news.id]);
    await q(`UPDATE mail_threads SET project_id = $2, state = 'nem_igenyel' WHERE id = $1`, [news.id, p.id]);
    await q(`UPDATE mail_messages SET sent_at = now() - interval '1 hour' WHERE thread_id = $1`, [news.id]);
    // ugyanahhoz a projekthez egy válaszra váró is jött: az nem lehet projekt-hír
    await q(`UPDATE mail_threads SET project_id = $2 WHERE id = $1`, [vv[1].id, p.id]);
    await q(`UPDATE mail_messages SET sent_at = now() - interval '1 hour' WHERE thread_id = $1 AND direction = 'in'`, [vv[1].id]);

    const lists = await Promise.all(TODO_KINDS.map((x) => kpiList(x)));
    const ids = lists.flat().filter((r) => r.type === 'level').map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);                          // nincs átfedés
    const [mine, claude, proj] = lists.map((l) => l.filter((r) => r.type === 'level').map((r) => r.id));
    expect(claude).toContain(vv[0].id);
    expect(proj).toContain(news.id);
    expect(proj).not.toContain(vv[1].id);
    expect([...mine, ...claude]).toContain(vv[1].id);
    const human = await humanDecisions();
    expect(new Set(mine)).toEqual(new Set(human.keys()));
    expect(new Set([...mine, ...claude])).toEqual(new Set([...vv.map((x) => x.id), ...human.keys()]));   // semmi nem vész el
    expect([...TODO_KINDS, ...NEWS_KINDS].sort()).toEqual([...KPI_KINDS].sort());
    // a Ma oldal kártyái: elöl a rád várók, utána a Claude-é, ugyanazok a levelek
    const its = await items(100);
    expect(its.filter((c) => c.decision).map((c) => c.id).sort()).toEqual([...mine].sort());
    expect(its.filter((c) => !c.decision).map((c) => c.id).sort()).toEqual([...claude].sort());
    expect(its.findIndex((c) => !c.decision)).toBe(mine.length);
  });

  it('olvasatlan bontás: válaszra vár + ami nem = összes olvasatlan; a csempe az olvasottat is számolja', async () => {
    const a = await thread('Tájékoztató levél', 1);
    const b = await thread('Törölt levelezés', 1);
    await q(`UPDATE mail_threads SET category = 'tajekoztato', unread = true WHERE id = $1`, [a.id]);
    await q(`UPDATE mail_threads SET hidden_at = now(), unread = true WHERE id = $1`, [b.id]);
    await q(`UPDATE mail_threads SET unread = false WHERE id = (SELECT id FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL ORDER BY last_message_at DESC LIMIT 1)`);
    const vv = (await q1<{ all: number; unread: number }>(`SELECT count(*)::int AS all, count(*) FILTER (WHERE unread)::int AS unread FROM mail_threads WHERE state = 'valaszra_var' AND category = 'normal' AND hidden_at IS NULL`))!;
    expect(vv.unread).toBeLessThan(vv.all);
    expect((await kpis()).newEmails).toBe(vv.all);                       // „válaszra vár”: az olvasott levelezés is benne van
    const u = await unreadBreakdown();
    expect(u.valaszra).toBe(vv.unread);                                  // a bontásban csak az olvasatlan
    expect(u.tajekoztato).toBeGreaterThanOrEqual(1);
    expect(u.torolt).toBe(1);
    expect(u.total).toBe(u.valaszra + u.tajekoztato + u.nemIgenyel + u.kesobbre + u.torolt + u.egyeb);
    const n = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM mail_threads WHERE unread`))!.n;
    expect(u.total).toBe(n);
  });
});

describe('OK mindegyik', () => {
  it('minden válaszra váró szál kész tervezete benne van (nem csak a látható kártyák); kockázatos, kézi, „nem kell válasz” és leiratkozott nincs', async () => {
    const all = await q<{ id: string; thread_id: string }>(`SELECT d.id, d.thread_id FROM drafts d JOIN mail_threads t ON t.id = d.thread_id
      WHERE d.status = 'aktiv' AND t.state = 'valaszra_var' AND t.category = 'normal' AND t.hidden_at IS NULL AND cardinality(d.risk_flags) = 0 AND d.source IS DISTINCT FROM 'kezi' AND NOT t.no_reply_suggested`);
    expect(all.length).toBeGreaterThanOrEqual(4);
    const r0 = await readyDrafts();
    expect(r0.total).toBe(all.length);
    expect(new Set(r0.ids)).toEqual(new Set(all.map((x) => x.id)));
    const shown = await items(1);                                        // csak 1 kártya látszik – a gomb mégis mindet viszi
    expect(r0.ids.length).toBeGreaterThan(shown.length);

    const [d1, d2, d3, d4] = all;
    await q(`UPDATE drafts SET risk_flags = '{jogi}' WHERE id = $1`, [d1.id]);
    await q(`UPDATE drafts SET source = 'kezi' WHERE id = $1`, [d2.id]);
    await q(`UPDATE mail_threads SET no_reply_suggested = true WHERE id = $1`, [d3.thread_id]);
    const to = (await q1<{ to_addrs: string[] }>(`SELECT to_addrs FROM drafts WHERE id = $1`, [d4.id]))!.to_addrs[0];
    await q(`INSERT INTO contact_optouts (pattern, status, source) VALUES ($1, 'aktiv', 'kezi')`, [to.toLowerCase()]);
    const r1 = await readyDrafts();
    for (const d of [d1, d2, d3, d4]) expect(r1.ids).not.toContain(d.id);
    // a leiratkozott címzett minden tervezete kiesik (lehet több is), a többi marad
    const rcpt = await q<{ id: string; a: string[] }>(`SELECT id, to_addrs || cc_addrs AS a FROM drafts WHERE id = ANY($1)`, [all.map((x) => x.id)]);
    const out = new Set([d1.id, d2.id, d3.id, ...rcpt.filter((x) => x.a.some((y) => y.toLowerCase() === to.toLowerCase())).map((x) => x.id)]);
    expect(new Set(r1.ids)).toEqual(new Set(all.map((x) => x.id).filter((id) => !out.has(id))));
  });
});

describe('🧵 Eddig – összefoglaló a hosszú levelezéshez', () => {
  it('csak 4+ levélnél kéri; elavult, kitöltendő és kitalált számot tartalmazó szöveget nem fogad el', async () => {
    const long = await thread('Publishing talk', 5, (i) => (i === 0 ? 'We can offer 12 000 EUR advance.' : `Follow-up ${i}.`));
    const short = await thread('Short talk', 3);
    const four = await thread('Four messages', 4);
    let p = await pendingRecaps();
    expect(p.find((x) => x.providerThreadId === four.th)?.messageCount).toBe(4);   // pontosan 4 levéltől
    const item = p.find((x) => x.providerThreadId === long.th)!;
    expect(item).toBeTruthy();
    expect(item.messageCount).toBe(5);
    expect(item.messages).toHaveLength(5);
    expect(p.find((x) => x.providerThreadId === short.th)).toBeUndefined();

    const base = { providerThreadId: long.th, lastMessageId: item.lastMessageId };
    expect(await ingestRecap({ ...base, lastMessageId: 'regi-azonosito', text: 'A kiadó előleget ajánlott, mi a buildet küldjük.' })).toMatchObject({ ok: false, reason: expect.stringMatching(/új levél/) });
    expect(await ingestRecap({ ...base, text: 'A kiadó 15 000 EUR előleget ajánlott, mi a buildet küldjük.' })).toMatchObject({ ok: false, reason: expect.stringMatching(/15 000/) });
    expect(await ingestRecap({ ...base, text: 'A kiadó előleget ajánlott, a határidő [dátum], mi a buildet küldjük.' })).toMatchObject({ ok: false, reason: expect.stringMatching(/Kitöltendő/) });
    const shortLast = (await q1<{ provider_message_id: string }>(`SELECT m.provider_message_id FROM mail_threads t JOIN mail_messages m ON m.id = t.last_message_id WHERE t.id = $1`, [short.id]))!.provider_message_id;
    expect(await ingestRecap({ providerThreadId: short.th, lastMessageId: shortLast, text: 'Rövid levelezés összefoglalója itt van.' })).toMatchObject({ ok: false, reason: expect.stringMatching(/Rövid/) });
    expect(await ingestRecap({ ...base, text: 'A kiadó 12 000 EUR előleget ajánlott; mi a buildet küldjük, ők visszajeleznek.' })).toMatchObject({ ok: true });

    const t = (await q1<{ recap: { text: string; count: number; by: string; messageId: string }; last_message_id: string }>(`SELECT recap, last_message_id FROM mail_threads WHERE id = $1`, [long.id]))!;
    expect(t.recap).toMatchObject({ count: 5, by: 'chat', messageId: t.last_message_id });
    expect((await items(200)).find((c) => c.id === long.id)!.recap!.text).toMatch(/12 000 EUR/);
    p = await pendingRecaps();
    expect(p.find((x) => x.providerThreadId === long.th)).toBeUndefined();   // naprakész → nem kéri újra
    const keys = Object.keys(await pendingForChat());
    expect(keys).toEqual(expect.arrayContaining(['recapsNeeded', 'negativesToCheck']));
  });
});

describe('negatív jelzés ellenőrzése (Claude)', () => {
  it('valós → címke; téves → visszavonva, a hozzá tartozó AI-döntés is lezárul; kétszer nem dönthető', async () => {
    const a = await romlik('Alpha', 'We would need exclusivity.');
    const b = await romlik('Beta', 'This is an exclusive preview for press.');
    const pend = await pendingNegatives();
    expect(pend.map((x) => x.projectId)).toEqual(expect.arrayContaining([a, b]));
    const before = await kpis();

    expect(await ingestNegative({ projectId: a, verdict: 'valos', label: 'nagyon hosszú négy szavas', reason: '' })).toMatchObject({ ok: false });
    expect(await ingestNegative({ projectId: a, verdict: 'valos', label: '30 nap', reason: '' })).toMatchObject({ ok: false });
    expect(await ingestNegative({ projectId: a, verdict: 'valos', label: 'Quest-kizárólagosság', reason: 'A partner kizárólagosságot kér.' })).toMatchObject({ ok: true });
    const na = (await negatives()).find((x) => x.project_id === a)!;
    expect(na).toMatchObject({ label: 'Quest-kizárólagosság', checked: true, quote: 'We would need exclusivity.' });
    expect(await ingestNegative({ projectId: a, verdict: 'teves', label: '', reason: 'mégsem' })).toMatchObject({ ok: false });   // már ellenőrizve

    expect(await ingestNegative({ projectId: b, verdict: 'teves', label: '', reason: '' })).toMatchObject({ ok: false });          // indoklás kell
    expect(await ingestNegative({ projectId: b, verdict: 'teves', label: '', reason: 'Az „exclusive preview” itt sajtóelőzetes, nem kizárólagosság.' })).toMatchObject({ ok: true });
    const pb = (await q1<{ deal_health: string; deal_issue: string }>(`SELECT deal_health, deal_issue FROM projects WHERE id = $1`, [b]))!;
    expect(pb).toEqual({ deal_health: 'rendben', deal_issue: '' });
    expect((await q1<{ status: string }>(`SELECT status FROM project_decisions WHERE project_id = $1`, [b]))!.status).toBe('elvetve');
    expect((await q1<{ status: string }>(`SELECT status FROM project_decisions WHERE project_id = $1`, [a]))!.status).toBe('nyitott');
    const after = await kpis();
    expect(after.negatives).toBe(before.negatives - 1);
    expect(after.decisions).toBe(before.decisions - 1);
    expect((await pendingNegatives()).map((x) => x.projectId)).not.toContain(a);
    const ev = await q<{ text: string }>(`SELECT text FROM project_events WHERE project_id = $1 ORDER BY at`, [b]);
    expect(ev.at(-1)!.text).toMatch(/téves volt/);
  });
});
