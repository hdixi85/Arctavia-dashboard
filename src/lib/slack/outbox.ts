import { audit } from '../audit';
import { q, q1 } from '../db';
import { testerGames, type TesterGame } from '../qa-game';
import { threadState } from '../qa-thread';
import { labelOf, QUESTIONS } from '../qa-thread-parse';
import { budapestDay } from '../time';
import { slackApi, slackConfigured, type SlackResult } from './client';
import { confirmation, mainMessage, noteAck, reminderMessage, testMessage, threadIntro, type MainData } from './messages';
import { getSlackSettings, slackInUse, type SlackSettings } from './settings';

/**
 * Tranzakciós outbox a Slack felé (8.2):
 *  - dedupe kulcs: feladatonként pontosan egy főüzenet; ismételt kérés nem posztol újat;
 *  - próbaüzem: amíg az admin nem kapcsolja be az éles küldést, az üzenet „próba” állapotba kerül (mit küldött volna);
 *  - STOP: szünetel, semmi nem megy ki; bizonytalan eredményű főüzenet „ismeretlen” lesz (vak újraküldés helyett admin dönt);
 *  - 429: a Slack által kért várakozás után újra.
 */
export type OutboxKind = 'qa_main' | 'qa_thread_intro' | 'qa_status' | 'qa_confirmation' | 'qa_reminder' | 'qa_note_ack' | 'test';
const THREAD: OutboxKind[] = ['qa_thread_intro', 'qa_confirmation', 'qa_reminder', 'qa_note_ack'];
/** Csak nyitott feladatnál van értelme (a státuszfrissítés és a visszaigazolás lezárt feladatnál is mehet). */
const OPEN_ONLY: OutboxKind[] = ['qa_main', 'qa_thread_intro', 'qa_reminder', 'qa_note_ack'];
const MAX_ATTEMPTS = 5;
const FALLBACK_URL = () => (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');

export async function enqueue(kind: OutboxKind, assignmentId: string | null, dedupe: string, by: string | null = null, opts: { force?: boolean } = {}) {
  if (!opts.force && !slackInUse(await getSlackSettings())) return false;
  const r = await q(`INSERT INTO slack_outbox (kind, assignment_id, dedupe, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (dedupe) DO NOTHING RETURNING id`, [kind, assignmentId, dedupe, by]);
  return r.length > 0;
}
/** Csak ha a feladatnak már van (vagy sorban áll) főüzenete – különben a thread-üzenetnek nincs hová mennie. */
export async function enqueueThread(kind: OutboxKind, assignmentId: string, dedupe: string) {
  const main = await q1(`SELECT 1 FROM slack_outbox WHERE kind = 'qa_main' AND assignment_id = $1`, [assignmentId]);
  if (!main) return false;
  return enqueue(kind, assignmentId, dedupe);
}
/** A főüzenet státuszának frissítése (chat.update) – állapotonként egyszer. */
export const enqueueStatus = (assignmentId: string, status: string) => enqueueThread('qa_status', assignmentId, `qa_status:${assignmentId}:${status}`);

type ARow = { id: string; game_id: string; game_name: string; genre: string; platform: string; build: string; due_on: string; status: string; retest_of: string | null;
  tester_name: string; tester_slack: string | null; slack_channel: string | null; slack_ts: string | null; store_url: string | null;
  brief: string; release_state: string; has_demo: boolean; has_access: boolean; has_story: boolean };
/** Hol tart a fejlesztés – a játék adatlapjáról (szöveg, nem találgatás). */
export function devStageText(releaseState: string, hasDemo: boolean): string {
  const map: Record<string, string> = { megjelent: 'megjelent', hamarosan: 'hamarosan megjelenik', 'early access': 'Early Access', prototipus: 'prototípus', 'prototípus': 'prototípus' };
  const rs = (releaseState ?? '').trim().toLowerCase();
  const parts = [rs ? map[rs] ?? releaseState.trim() : '', hasDemo ? 'demó elérhető' : ''].filter(Boolean);
  return parts.join(', ');
}
async function loadAssignment(id: string): Promise<ARow | null> {
  return q1<ARow>(`SELECT a.id, a.game_id, g.name AS game_name, g.genre, a.platform, a.build, a.due_on, a.status, a.retest_of, t.name AS tester_name, t.slack_user_id AS tester_slack,
      a.slack_channel, a.slack_ts, a.brief, g.release_state, g.has_demo, a.has_story,
      ((a.key_id IS NOT NULL AND a.key_approved_at IS NOT NULL) OR a.build_url <> '') AS has_access,
      (SELECT l.url FROM game_links l WHERE l.game_id = a.game_id AND l.kind IN ('steam', 'quest') AND (l.checked_at IS NOT NULL OR l.source_type = 'store') ORDER BY l.kind = 'steam' DESC LIMIT 1) AS store_url
    FROM qa_assignments a JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id WHERE a.id = $1`, [id]);
}
const mainData = (a: ARow, s: SlackSettings, g: TesterGame | undefined): MainData => ({ assignmentId: a.id, gameName: a.game_name, storeUrl: a.store_url, platform: a.platform, build: a.build, genre: a.genre,
  dueOn: a.due_on, status: a.status, testerName: a.tester_name, testerSlack: a.tester_slack, appUrl: s.appUrl || FALLBACK_URL(), retest: !!a.retest_of,
  madeFor: g?.madeFor, description: g?.description, blurb: a.brief, devStage: devStageText(a.release_state, a.has_demo), videoUrl: g?.videoUrl, videoFrom: g?.videoFrom, hasAccess: a.has_access });

/** Az elküldendő üzenet felépítése a jelenlegi adatokból (a nyers kulcs soha nincs benne). */
async function build(kind: OutboxKind, a: ARow | null, s: SlackSettings): Promise<{ text: string; blocks: unknown[] } | null> {
  if (kind === 'test') return testMessage();
  if (!a) return null;
  switch (kind) {
    case 'qa_main': case 'qa_status': return mainMessage(mainData(a, s, (await testerGames([a.game_id])).get(a.game_id)));
    case 'qa_thread_intro': return threadIntro({ assignmentId: a.id, testerSlack: a.tester_slack, testerName: a.tester_name, appUrl: s.appUrl || FALLBACK_URL(), story: a.has_story });
    case 'qa_reminder': return reminderMessage({ testerSlack: a.tester_slack, testerName: a.tester_name, dueOn: a.due_on, overdue: a.due_on < budapestDay(new Date()) });
    case 'qa_note_ack': {
      if (a.status !== 'assigned' && a.status !== 'in_progress') return null;   // közben beküldte / lezárult – nincs mit kérni
      const st = await threadState(a.id);
      if (!st.hasNotes) return null;
      return noteAck({ assignmentId: a.id, testerSlack: a.tester_slack, testerName: a.tester_name, appUrl: s.appUrl || FALLBACK_URL(), dims: st.dims, score: st.score, complete: st.complete, rest: st.rest && !st.complete && st.extractKey !== st.noteKey,
        missing: st.missing.map((k) => ({ no: QUESTIONS.findIndex((x) => x.key === k) + 1, label: labelOf(k) })) });
    }
    case 'qa_confirmation': {
      const r = await q1<Record<string, number> & { critical: boolean }>(`SELECT s_gameplay, s_visual, s_technical, s_vr, s_unique, s_replay, s_commercial, critical FROM qa_reports WHERE assignment_id = $1`, [a.id]);
      return r ? confirmation(r as never) : null;
    }
  }
  return null;
}

type Row = { id: string; kind: OutboxKind; assignment_id: string | null; attempts: number };
export async function processOutbox(limit = 10): Promise<{ sent: number; dryRun: number; failed: number; deferred: number; paused?: boolean }> {
  const s = await getSlackSettings();
  const out = { sent: 0, dryRun: 0, failed: 0, deferred: 0 };
  if (s.paused) return { ...out, paused: true };
  // elakadt „küldés alatt”: főüzenetnél bizonytalan (lehet, hogy kiment) → ismeretlen; a többi újrapróbálható
  await q(`UPDATE slack_outbox SET status = CASE WHEN kind = 'qa_main' THEN 'unknown' ELSE 'pending' END,
      last_error = 'Megszakadt küldés – az eredmény bizonytalan.' WHERE status = 'sending' AND next_at < now() - interval '10 minutes'`);
  const live = s.live && slackConfigured() && !!s.channelId;
  // egyesével foglalunk le (2026-12-28): ha a folyamat közben leáll, legfeljebb az éppen küldött üzenet bizonytalan, a többi sorban marad
  for (let n = 0; n < limit; n++) {
    if (n && (await getSlackSettings()).paused) return { ...out, paused: true };
    const r = (await q<Row>(`UPDATE slack_outbox SET status = 'sending', next_at = now()
      WHERE id = (SELECT id FROM slack_outbox WHERE status = 'pending' AND next_at <= now() ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, kind, assignment_id, attempts`))[0];
    if (!r) break;
    let a: ARow | null, msg: Awaited<ReturnType<typeof build>>;
    try {
      a = r.assignment_id ? await loadAssignment(r.assignment_id) : null;
      if (a && OPEN_ONLY.includes(r.kind) && a.status !== 'assigned' && a.status !== 'in_progress') {
        await q(`UPDATE slack_outbox SET status = 'skipped', last_error = $2 WHERE id = $1`, [r.id, a.status === 'cancelled' ? 'A tesztfeladatot visszavonták.' : 'A teszt közben elkészült, már nincs mit kiküldeni.']);
        continue;
      }
      msg = await build(r.kind, a, s);
    } catch (e) {
      // átmeneti hiba az üzenet összeállításánál (pl. adatbázis): semmi nem ment ki, ezért újrapróbálható – nem veszhet el csendben
      await q(`UPDATE slack_outbox SET status = $2, attempts = attempts + 1, last_error = $3, next_at = now() + interval '2 minutes' WHERE id = $1`,
        [r.id, r.attempts + 1 >= MAX_ATTEMPTS ? 'failed' : 'pending', `Nem sikerült összeállítani: ${(e as Error).message}`.slice(0, 300)]);
      out.failed++; continue;
    }
    if (!msg) { await q(`UPDATE slack_outbox SET status = 'skipped', last_error = 'Nincs mit küldeni (hiányzó adat).' WHERE id = $1`, [r.id]); continue; }
    const preview = msg.text.slice(0, 2000);
    if (!live) { await q(`UPDATE slack_outbox SET status = 'dry_run', preview = $2, channel = $3 WHERE id = $1`, [r.id, preview, s.channelId]); out.dryRun++; continue; }
    const needsThread = THREAD.includes(r.kind) || r.kind === 'qa_status';
    if (needsThread && !a?.slack_ts) {
      const main = await q1<{ status: string }>(`SELECT status FROM slack_outbox WHERE kind = 'qa_main' AND assignment_id = $1`, [r.assignment_id]);
      if (main && ['pending', 'sending'].includes(main.status)) { await q(`UPDATE slack_outbox SET status = 'pending', next_at = now() + interval '30 seconds' WHERE id = $1`, [r.id]); out.deferred++; continue; }
      await q(`UPDATE slack_outbox SET status = 'skipped', preview = $2, last_error = 'A főüzenet nem ment ki, ezért a threadbe sem.' WHERE id = $1`, [r.id, preview]); continue;
    }
    let res: SlackResult;
    try {
      const common = { text: msg.text, blocks: msg.blocks, unfurl_links: false, unfurl_media: false };
      if (r.kind === 'qa_status') res = await slackApi('chat.update', { channel: a!.slack_channel, ts: a!.slack_ts, text: msg.text, blocks: msg.blocks });
      else if (needsThread) res = await slackApi('chat.postMessage', { channel: a!.slack_channel, thread_ts: a!.slack_ts, ...common });
      else res = await slackApi('chat.postMessage', { channel: s.channelId, ...common });
    } catch (e) {
      // hálózati hiba / időtúllépés: nem tudjuk, kiment-e → főüzenetnél nincs vak újraküldés
      const uncertain = r.kind === 'qa_main' || r.attempts + 1 >= MAX_ATTEMPTS;
      await q(`UPDATE slack_outbox SET status = $2, attempts = attempts + 1, last_error = $3, next_at = now() + interval '2 minutes', preview = $4 WHERE id = $1`,
        [r.id, uncertain ? (r.kind === 'qa_main' ? 'unknown' : 'failed') : 'pending', String((e as Error).message).slice(0, 300), preview]);
      out.failed++; continue;
    }
    if (res.ok) {
      await q(`UPDATE slack_outbox SET status = 'sent', sent_at = now(), ts = $2, channel = $3, preview = $4, attempts = attempts + 1, last_error = NULL WHERE id = $1`, [r.id, res.ts ?? null, res.channel ?? s.channelId, preview]);
      if (r.kind === 'qa_main' && a && res.ts) {
        const ch = res.channel ?? s.channelId;
        const pl = await slackApi('chat.getPermalink', { channel: ch, message_ts: res.ts }).catch(() => ({ ok: false } as SlackResult));
        await q(`UPDATE qa_assignments SET slack_channel = $2, slack_ts = $3, slack_permalink = $4, updated_at = now() WHERE id = $1`, [a.id, ch, res.ts, pl.ok ? pl.permalink ?? null : null]);
        await enqueue('qa_thread_intro', a.id, `qa_thread_intro:${a.id}`);
      }
      out.sent++;
    } else if (res.error === 'ratelimited') {
      await q(`UPDATE slack_outbox SET status = 'pending', next_at = now() + make_interval(secs => $2), last_error = 'Slack: túl sok kérés, később újra.' WHERE id = $1`, [r.id, res.retryAfter ?? 30]);
      out.deferred++;
    } else {
      // a Slack kifejezetten elutasította (nem ment ki) → újrapróbálható, a végén hiba
      const final = r.attempts + 1 >= MAX_ATTEMPTS || ['channel_not_found', 'not_in_channel', 'invalid_auth', 'not_authed', 'account_inactive', 'is_archived', 'missing_scope'].includes(res.error ?? '');
      await q(`UPDATE slack_outbox SET status = $2, attempts = attempts + 1, last_error = $3, next_at = now() + make_interval(mins => $4), preview = $5 WHERE id = $1`,
        [r.id, final ? 'failed' : 'pending', `Slack: ${res.error ?? 'ismeretlen hiba'}`, Math.min(60, 2 ** (r.attempts + 1)), preview]);
      out.failed++;
    }
  }
  return out;
}

/** Admin: kézi újraküldés (próba, hibás, ismeretlen vagy kihagyott tétel). Ismeretlen főüzenetnél az admin erősíti meg, hogy nem ment ki. */
export async function retryOutbox(id: string, by: string) {
  const r = await q(`UPDATE slack_outbox SET status = 'pending', attempts = 0, next_at = now(), last_error = NULL WHERE id = $1 AND status IN ('failed', 'dry_run', 'unknown', 'skipped') RETURNING kind`, [id]);
  if (!r.length) return false;
  await audit({ userId: by, action: 'slack_resend', entityType: 'slack_outbox', entityId: id });
  return true;
}

export type OutboxItem = { id: string; kind: OutboxKind; status: string; game_name: string | null; tester_name: string | null; last_error: string | null; preview: string; created_at: Date; sent_at: Date | null; attempts: number };
export async function outboxList(limit = 30, assignmentId?: string): Promise<OutboxItem[]> {
  return q<OutboxItem>(`SELECT o.id, o.kind, o.status, g.name AS game_name, t.name AS tester_name, o.last_error, o.preview, o.created_at, o.sent_at, o.attempts
    FROM slack_outbox o LEFT JOIN qa_assignments a ON a.id = o.assignment_id LEFT JOIN games g ON g.id = a.game_id LEFT JOIN users t ON t.id = a.tester_id
    WHERE ($2::uuid IS NULL OR o.assignment_id = $2) ORDER BY o.created_at DESC LIMIT $1`, [limit, assignmentId ?? null]);
}
