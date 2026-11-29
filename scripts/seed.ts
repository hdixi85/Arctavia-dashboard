import './env';
import bcrypt from 'bcryptjs';
import { closePool, pool } from '../src/lib/db';
import { syncInbox } from '../src/lib/inbox';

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
    ('mark.ablonczy@arctavia.games', 'Márk', $1, 'member')
    ON CONFLICT (email) DO NOTHING`, [hash]);

  const hasProjects = (await p.query('SELECT 1 FROM projects LIMIT 1')).rowCount;
  if (!hasProjects) await p.query(`INSERT INTO projects (name, partner, kind, keywords, partner_domains) VALUES
    ('Nordlight Racers', 'Polar Pixel Studio', 'futo', '{Nordlight}', '{polarpixel.example}'),
    ('Hollow Keep VR', 'Ember Forge', 'futo', '{"Hollow Keep"}', '{emberforge.example}'),
    ('Skyline Couriers', 'Tinyroof Games', 'asztalon', '{"Skyline Couriers"}', '{}')`);

  const now = Date.now();
  const ago = (h: number) => new Date(now - h * 3600_000);
  const inDays = (d: number) => new Date(now + d * 864e5).toISOString().slice(0, 10);
  type M = { id: string; th: string; dir?: 'in' | 'out'; from: string; name: string; to?: string[]; cc?: string[]; replyTo?: string; subject: string; body: string; at: Date; headers?: Record<string, string>; att?: { name: string; size: number; mimeType: string }[] };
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
      body: 'Hello Arctavia,\n\nWe are a 4-person team pitching Lantern Drift, a co-op exploration game for PC VR and Quest.\nPlayable build: https://brightmoth.example/build (Steam key inside)\nGameplay video: https://youtube.com/watch?v=demo123\nControls: standard VR locomotion, grab and throw with triggers.\nWishlists: 4,100, budget need described in the deck.\n\nThanks,\nMira', at: ago(8),
      att: [{ name: 'LanternDrift_deck.pdf', size: 2400000, mimeType: 'application/pdf' }] },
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
    { id: 'd12a', th: 't-fail', from: 'fail@bounce.example', name: '[Demó-teszt] Elutasított küldés', subject: '[Demó-teszt] Sikertelen küldés',
      body: 'Hi,\n\nThis demo thread simulates a provider rejecting the send. Free steam key for a giveaway please?\n\nThanks', at: ago(7) },
  ];
  for (const m of msgs) {
    await p.query(
      `INSERT INTO demo_mailbox (provider_message_id, provider_thread_id, direction, from_addr, from_name, reply_to, to_addrs, cc_addrs, subject, body_text, attachments, headers, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (provider_message_id) DO NOTHING`,
      [m.id, m.th, m.dir ?? 'in', m.from, m.name, m.replyTo ?? null, m.to ?? [ME], m.cc ?? [], m.subject, m.body, JSON.stringify(m.att ?? []),
        JSON.stringify({ 'Message-ID': `<${m.id}@demo.example>`, ...(m.headers ?? {}) }), m.at],
    );
  }
  const r = await syncInbox();
  if (log) {
    console.log('✔ Demóadat betöltve:', JSON.stringify(r));
    console.log(`  Belépés: dani@arctavia.games / ${pw}  (admin)   ·   mark.ablonczy@arctavia.games / ${pw}`);
  }
}

if (require.main === module) seed().then(closePool).catch((e) => { console.error(e); process.exit(1); });
