import './env';
import bcrypt from 'bcryptjs';
import { closePool, pool } from '../src/lib/db';
import { syncInbox } from '../src/lib/inbox';
import { addDecision, addNote, addTodo, saveFinance } from '../src/lib/projects';
import { createReminder } from '../src/lib/reminders';
import { setFinanceSetting } from '../src/lib/settings';
import { createFollowUps } from '../src/lib/followup';
import type { FinanceInputs } from '../src/lib/finance';
import { LANTERN_DECK_B64 } from './demo-deck';

/**
 * Demóadat: KIZÁRÓLAG mesterséges cégek, nevek és címek (.example domainek).
 * A „[Demó-teszt]” jelölésű szálak a hibakezelés kipróbálására valók (időtúllépés, elutasított küldés).
 */
export async function seed(log = true) {
  const p = pool();
  const pw = process.env.DEMO_PASSWORD || 'arctavia-demo';
  const hash = await bcrypt.hash(pw, 10);
  await p.query(`INSERT INTO users (email, name, password_hash, role) VALUES
    ('dani@arctavia.games', 'Dani', $1, 'admin'),
    ('mark.ablonczy@arctavia.games', 'Márk', $1, 'csapattag')
    ON CONFLICT (email) DO NOTHING`, [hash]);

  const hasProjects = (await p.query('SELECT 1 FROM projects LIMIT 1')).rowCount;
  if (!hasProjects) await p.query(`INSERT INTO projects (name, partner, kind, keywords, partner_domains) VALUES
    ('Nordlight Racers', 'Polar Pixel Studio', 'futo', '{Nordlight}', '{polarpixel.example}'),
    ('Hollow Keep VR', 'Ember Forge', 'futo', '{"Hollow Keep"}', '{emberforge.example}'),
    ('Skyline Couriers', 'Tinyroof Games', 'asztalon', '{"Skyline Couriers"}', '{}')`);

  const now = Date.now();
  const ago = (h: number) => new Date(now - h * 3600_000);
  const inDays = (d: number) => new Date(now + d * 864e5).toISOString().slice(0, 10);
  type M = { id: string; th: string; dir?: 'in' | 'out'; from: string; name: string; to?: string[]; cc?: string[]; replyTo?: string; subject: string; body: string; at: Date; headers?: Record<string, string>; att?: { name: string; size: number; mimeType: string; data?: string }[] };
  const ME = 'info@arctavia.games';
  const msgs: M[] = [
    { id: 'd1a', th: 't-nordlight', from: 'lena@polarpixel.example', name: 'Lena Varga', cc: ['ops@polarpixel.example'], subject: 'Nordlight Racers – milestone 3 review',
      body: `Hi Arctavia team,\n\nMilestone 3 build is uploaded to the shared folder. Could you confirm that you can review it by ${inDays(2)}? Our investor call depends on your feedback.\n\nThanks,\nLena`, at: ago(5),
      att: [{ name: 'M3_changelog.pdf', size: 182000, mimeType: 'application/pdf' }] },
    { id: 'd2a', th: 't-hollow', from: 'sam@emberforge.example', name: 'Sam Ortiz', subject: 'Hollow Keep VR – Quest performance notes',
      body: 'Hello,\n\nFollowing up on our last call: we fixed the hand-tracking jitter. Do you want us to send the new build now or wait for the full patch next week?\n\nBest,\nSam', at: ago(30) },
    { id: 'd2b', th: 't-hollow', dir: 'out', from: ME, name: 'Arctavia', to: ['sam@emberforge.example'], subject: 'Re: Hollow Keep VR – Quest performance notes',
      body: 'Hi Sam,\n\nThanks – please send the full patch when ready.\n\nBest regards,\nThe Arctavia Team', at: ago(26) },
    { id: 'd2c', th: 't-hollow', from: 'sam@emberforge.example', name: 'Sam Ortiz', subject: 'Re: Hollow Keep VR – Quest performance notes',
      body: 'Great, the full patch is ready. Here is the build link: https://files.example/hollowkeep-1.4.apk . Let us know what you think.\n\nSam', at: ago(3) },
    { id: 'd3a', th: 't-pitch-full', from: 'mira@brightmoth.example', name: 'Mira Kovács', subject: 'Publishing pitch: Lantern Drift (PC/VR co-op)',
      body: 'Hello Arctavia,\n\nWe are a 4-person team pitching Lantern Drift, a co-op exploration game for PC VR and Quest.\nPlayable build: https://brightmoth.example/build\nSteam key for your team: LDR7K-9QX2M-4TZ8P\nGameplay video: https://youtube.com/watch?v=demo123\nControls: standard VR locomotion, grab and throw with triggers.\nWishlists: 4,100, budget need described in the deck.\n\nThanks,\nMira', at: ago(8),
      att: [{ name: 'LanternDrift_deck.pdf', size: Math.round(LANTERN_DECK_B64.length * 0.75), mimeType: 'application/pdf', data: LANTERN_DECK_B64 }] },
    { id: 'd4a', th: 't-pitch-missing', from: 'theo@quietfox.example', name: 'Theo Brandt', subject: 'New game pitch – Rustwood Tactics',
      body: 'Hi,\n\nI am a solo developer working on Rustwood Tactics, a turn-based tactics game for PC. I would love to work with a publisher. Here is a trailer: https://youtu.be/trailer42\n\nCheers,\nTheo', at: ago(20) },
    { id: 'd5a', th: 't-contract', from: 'legal@stonepine.example', name: 'Ines Park', subject: 'Agreement draft – revenue share and exclusivity',
      body: 'Dear Arctavia,\n\nAttached is our agreement draft. Can you confirm the 30% revenue share and a 12-month exclusivity period? We need your answer by the end of the week.\n\nKind regards,\nInes Park\nStonepine Interactive', at: ago(10),
      att: [{ name: 'Stonepine_agreement_v2.docx', size: 64000, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }] },
    { id: 'd6a', th: 't-news', from: 'newsletter@vrweekly.example', name: 'VR Weekly', subject: 'VR Weekly #212 – store trends',
      body: 'This week in VR... Unsubscribe here.', at: ago(12), headers: { 'List-Unsubscribe': '<mailto:unsub@vrweekly.example>' } },
    { id: 'd7a', th: 't-notify', from: 'no-reply@storeportal.example', name: 'Store Portal', subject: 'Your payout report is ready',
      body: 'Your monthly report is available in the dashboard.', at: ago(14), headers: { 'Auto-Submitted': 'auto-generated' } },
    { id: 'd8a', th: 't-keys', from: 'gamer4life@mail.example', name: 'Alex', subject: 'Free Steam key for my channel?',
      body: 'Hey, can I get a free steam key for my curator page and giveaway? Thanks!', at: ago(40) },
    { id: 'd9a', th: 't-replyto', from: 'events@pixelfair.example', name: 'Pixel Fair', replyTo: 'booth@pixelfair.example', subject: 'Pixel Fair 2027 – showcase slot',
      body: 'Hello,\n\nWould Arctavia like to show a title in the indie showcase? Please reply to our booth team.\n\nPixel Fair', at: ago(50) },
    { id: 'd10a', th: 't-question', from: 'nora@oakbit.example', name: 'Nora Lind', cc: ['dev@oakbit.example'], subject: 'Question about your review process',
      body: 'Hi,\n\nHow long does your review process usually take after we send a build?\n\nNora', at: ago(28) },
    { id: 'd11a', th: 't-timeout', from: 'timeout@slowmail.example', name: '[Demó-teszt] Időtúllépés', subject: '[Demó-teszt] Küldés időtúllépéssel',
      body: 'Hello,\n\nI am a solo developer looking for a publisher for my game Tidebound (PC). Playable build: https://slowmail.example/tidebound.zip\nGameplay video: https://youtu.be/tide1\nControls: WASD + mouse.\nWishlists: 900.\n\n(Demo: replying to this thread simulates a provider timeout.)', at: ago(6) },
    // 3. fázis: utánkövetés bemutatása – a mi levelünk az utolsó, napok óta nincs rá válasz
    { id: 'd13a', th: 't-followup', from: 'nora@starfall.example', name: 'Nora Lindqvist', subject: 'Starfall Tactics – trailer feedback',
      body: 'Hi Arctavia,\n\nWe uploaded the new trailer cut. Could you share your feedback on the first 10 seconds?\n\nThanks,\nNora', at: ago(8 * 24) },
    { id: 'd13b', th: 't-followup', dir: 'out', from: ME, name: 'Arctavia', to: ['nora@starfall.example'], subject: 'Re: Starfall Tactics – trailer feedback',
      body: 'Hi Nora,\n\nThanks for the new cut. Before we finalise our notes, could you send the current wishlist count and the planned release window?\n\nBest regards,\nThe Arctavia Team', at: ago(6 * 24) },
    { id: 'd12a', th: 't-fail', from: 'fail@bounce.example', name: '[Demó-teszt] Elutasított küldés', subject: '[Demó-teszt] Sikertelen küldés',
      body: 'Hi,\n\nThis demo thread simulates a provider rejecting the send. Free steam key for a giveaway please?\n\nThanks', at: ago(7) },
  ];
  // demó: a „tiszta lap” határidő a múltban van, így a demólevelekre rendesen készül tervezet
  await p.query(`INSERT INTO app_settings (key, value) VALUES ('history.cutoff', to_jsonb(to_char((now() - interval '60 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  for (const m of msgs) {
    await p.query(
      `INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, reply_to, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (provider_message_id) DO NOTHING`,
      [m.id, m.th, m.dir ?? 'in', m.from, m.name, m.replyTo ?? null, m.to ?? [ME], m.cc ?? [], m.subject, m.body, JSON.stringify(m.att ?? []),
        JSON.stringify({ 'Message-ID': `<${m.id}@demo.example>`, ...(m.headers ?? {}) }), m.at],
    );
  }
  const r = await syncInbox();
  await seedPhase2(p);
  await createFollowUps();
  if (log) {
    console.log('✔ Demóadat betöltve:', JSON.stringify(r));
    console.log(`  Belépés: dani@arctavia.games / ${pw}  (admin)   ·   mark.ablonczy@arctavia.games / ${pw}`);
  }
}

/**
 * 2. fázis demóadat. A pénzügyi BEÁLLÍTÁSOK a felhasználótól kapott értékek (2 500 000 Ft/hó, 4 fő, 30% platformdíj);
 * a 168 óra/fő/hó FELTÉTELEZÉS. Célfedezet és céges minimumdíj szándékosan üres (még nincs megadva).
 * A projektek, döntések és számok KITALÁLT demóadatok – éles használat előtt törlendők.
 */
async function seedPhase2(p: ReturnType<typeof pool>) {
  if ((await p.query("SELECT 1 FROM app_settings WHERE key LIKE 'finance.%' LIMIT 1")).rowCount) return;
  await setFinanceSetting('teamMonthlyCostHuf', 2_500_000, null);
  await setFinanceSetting('teamSize', 4, null);
  await setFinanceSetting('hoursPerPersonMonth', 168, null);
  await setFinanceSetting('platformFeePct', 30, null);
  const admin = (await p.query<{ id: string }>("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1")).rows[0].id;
  const id = async (name: string) => (await p.query<{ id: string }>('SELECT id FROM projects WHERE name = $1', [name])).rows[0].id;
  const day = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
  const at = (d: number, h = 9) => { const x = new Date(Date.now() + d * 864e5); x.setUTCHours(h - 1, 0, 0, 0); return x.toISOString(); };

  await p.query(`UPDATE projects SET phase='Milestone 3 review', priority='surgos', internal_owner='Dani', external_decider='Lena Varga (Polar Pixel)',
    ball='nalunk', next_step='M3 build átnézése és visszajelzés', next_step_owner='Márk', next_step_due=$1,
    description='Demó: kitalált versenyjáték-kiadási projekt.' WHERE name='Nordlight Racers'`, [day(2)]);
  await p.query(`UPDATE projects SET phase='Quest optimalizálás', priority='fontos', internal_owner='Márk', external_decider='Sam Ortiz (Ember Forge)',
    ball='naluk', next_step='Teljes patch tesztelése után döntés a megjelenési dátumról', next_step_owner='Sam Ortiz', next_step_due=$1,
    description='Demó: kitalált VR-projekt.' WHERE name='Hollow Keep VR'`, [day(-3)]);
  const nord = await id('Nordlight Racers'), hollow = await id('Hollow Keep VR'), sky = await id('Skyline Couriers');
  await addDecision(nord, { title: 'Vállaljuk-e a review-t a befektetői hívás előtt?', side: 'nalunk', decider: 'Dani', owner: 'Márk', due: day(1) }, admin);
  await addDecision(hollow, { title: 'Megjelenési dátum jóváhagyása', side: 'naluk', decider: 'Sam Ortiz', owner: 'Márk', due: day(-2) }, admin);
  await addTodo({ projectId: nord, title: 'M3 changelog átolvasása', owner: 'Márk', dueAt: at(1, 12) }, admin);
  await addTodo({ projectId: hollow, title: 'Quest build telepítése és teszt', owner: 'Dani', dueAt: at(-1, 15) }, admin);
  await addNote(hollow, 'Demó jegyzet: a kéz-követés hibáját a partner javította.', admin);
  await createReminder({ targetType: 'project', targetId: hollow, title: 'Rákérdezni a megjelenési dátumra', nextAt: at(0, 23), recurrence: 'munkanaponta' }, admin);

  // Asztalon – kitalált lehetőségek, eltérő kockázati képpel
  await p.query(`UPDATE projects SET phase='Első egyeztetés', internal_owner='Dani', external_decider='Tinyroof Games alapító', ball='naluk',
    next_step='Wishlist-adatok bekérése', next_step_owner='Dani', next_step_due=$1, genre='Kooperatív szállítós', platforms='{PC,Quest}',
    business_model='premium', arctavia_role='Marketing ügynök', strategic_fit=4, deal_probability=50, market_evidence='kozepes',
    description='Demó: kitalált lehetőség.' WHERE id=$2`, [day(5), sky]);
  const mk = async (name: string, partner: string, extra: string, vals: unknown[]) => {
    const r = await p.query<{ id: string }>(`INSERT INTO projects (name, partner, kind, created_by, internal_owner, ball, ${extra}) VALUES ($1,$2,'asztalon',$3,'Dani','nalunk',${vals.map((_, i) => '$' + (i + 4)).join(',')}) RETURNING id`, [name, partner, admin, ...vals]);
    return r.rows[0].id;
  };
  const lantern = await mk('Lantern Drift', 'Brightmoth Studio', 'genre, platforms, business_model, arctavia_role, strategic_fit, deal_probability, market_evidence, description, last_activity_at',
    ['Co-op kaland', '{PC,Quest}', 'premium', 'Kiadói marketing', 3, 30, 'gyenge', 'Demó: kitalált pitch.', new Date(Date.now() - 40 * 864e5)]);
  const frost = await mk('Frostbyte Arena', 'Glacier Nine', 'genre, platforms, business_model, arctavia_role, strategic_fit, deal_probability, market_evidence, description',
    ['Aréna PvP', '{PC}', 'f2p', 'UA kampány', 2, 20, 'nincs', 'Demó: kitalált F2P-lehetőség.']);

  const S = (units: number, avgPrice: number) => ({ units, avgPrice });
  const base = { vatPct: 0, refundPct: 5, otherDeductionPct: 0, fxDate: day(0), revenueBaseUncertain: false } as const;
  const fin: [string, FinanceInputs][] = [
    [sky, { ...base, model: 'premium', currency: 'EUR', fxRateToHuf: 400, scenarios: { pesszimista: S(8000, 12), alap: S(20000, 14), optimista: S(45000, 15) },
      dealStructure: 'fix_plus_pct', guaranteedFeeHuf: 6_000_000, commissionPct: 10, plannedHours: 480, externalCostHuf: 500_000, reserveHuf: 300_000, targetMarginPct: 30 }],
    [lantern, { ...base, model: 'premium', currency: 'EUR', fxRateToHuf: 400, scenarios: { pesszimista: S(3000, 10), alap: S(9000, 12), optimista: S(30000, 14) },
      dealStructure: 'min_guarantee_recoup', guaranteedFeeHuf: 2_000_000, commissionPct: 15, plannedHours: 400, externalCostHuf: 0, reserveHuf: 200_000, targetMarginPct: 30, revenueBaseUncertain: true }],
    [frost, { ...base, model: 'f2p', currency: 'EUR', fxRateToHuf: 400, scenarios: { pesszimista: { mau: 5000, payerPct: 1, spendPerPayerMonthly: 8 }, alap: { mau: 20000, payerPct: 2, spendPerPayerMonthly: 10 }, optimista: { mau: 60000, payerPct: 3, spendPerPayerMonthly: 12 } },
      dealStructure: 'fix_plus_pct', guaranteedFeeHuf: null, commissionPct: 12, plannedHours: 300, targetMarginPct: null }],
  ];
  for (const [pid, inp] of fin) await saveFinance(pid, inp, admin, null);
  // elavult elemzés bemutatása: 40 napos pénzügyi verzió
  await p.query("UPDATE finance_versions SET created_at = now() - interval '40 days' WHERE project_id = $1", [lantern]);
}

if (require.main === module) seed().then(closePool).catch((e) => { console.error(e); process.exit(1); });
