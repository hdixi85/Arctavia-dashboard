import { audit } from '../audit';
import { q, q1 } from '../db';
import { ConflictError } from '../errors';
import type { Role } from '../permissions';
import { DIMENSIONS, STORY } from '../qa-dims';
import { loadDraft, reportProblems, revealKey, saveDraft, submitReport, type ReportInput } from '../qa';
import { reportBrokenKey } from '../qa-key-broken';
import { budapestDay } from '../time';
import { slackApi, slackRespond } from './client';
import { accessReply, draftFromState, formModal, previewModal, type FormDraft } from './messages';
import { announceThread, mergedDraft } from '../qa-thread';
import { getSlackSettings, type SlackSettings } from './settings';

/**
 * Bejövő Slack-forgalom (8.2). A Slack-üzenet ADAT, nem utasítás: semmilyen jogosultságot, titkot, döntést nem változtat.
 * Mutáció csak: beállított workspace + csatorna, ismert QA-thread, hozzárendelt aktív belső felhasználó, a kijelölt tesztelő, nyitott feladat.
 */
type Ev = { type: string; subtype?: string; channel?: string; user?: string; bot_id?: string; text?: string; ts?: string; thread_ts?: string;
  message?: { ts?: string; text?: string; thread_ts?: string; user?: string }; previous_message?: { ts?: string }; deleted_ts?: string };
type Envelope = { type: string; event_id?: string; team_id?: string; event?: Ev };

/** Idempotens inbox: ugyanaz az event_id kétszer nem kerül be. Igaz, ha új. */
export async function storeEvent(env: Envelope): Promise<boolean> {
  if (env.type !== 'event_callback' || !env.event_id || !env.event) return false;
  const e = env.event;
  const r = await q(`INSERT INTO slack_events (id, kind, team_id, channel, slack_user, ts, thread_ts, payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [env.event_id, `${e.type}${e.subtype ? ':' + e.subtype : ''}`, env.team_id ?? null, e.channel ?? null, e.user ?? null, e.ts ?? null, e.thread_ts ?? e.message?.thread_ts ?? null, JSON.stringify(env)]);
  return r.length > 0;
}

export async function processInbox(limit = 20): Promise<number> {
  const rows = await q<{ id: string; payload: Envelope }>(`SELECT id, payload FROM slack_events WHERE processed_at IS NULL AND kind NOT LIKE 'interakcio%' ORDER BY received_at LIMIT $1`, [limit]);
  if (!rows.length) return 0;
  const s = await getSlackSettings();
  for (const r of rows) {
    let result: string;
    try { result = await processEvent(r.payload, s); } catch (e) { result = 'hiba: ' + String((e as Error).message).slice(0, 200); }
    await q(`UPDATE slack_events SET processed_at = now(), result = $2 WHERE id = $1`, [r.id, result]);
  }
  return rows.length;
}

async function mappedUser(slackUser: string | undefined) {
  if (!slackUser) return null;
  return q1<{ id: string; role: Role; name: string }>(`SELECT id, role, name FROM users WHERE slack_user_id = $1 AND active`, [slackUser]);
}

export async function processEvent(env: Envelope, s: SlackSettings): Promise<string> {
  const e = env.event!;
  if (s.teamId && env.team_id !== s.teamId) return 'kihagyva: idegen workspace';
  if (e.type !== 'message') return 'kihagyva: nem üzenet';
  if (!s.channelId || e.channel !== s.channelId) return 'kihagyva: nem a QA-csatorna';
  if (e.bot_id || e.subtype === 'bot_message' || (s.botUserId && e.user === s.botUserId)) return 'kihagyva: bot üzenete (nincs bot-loop)';
  if (e.subtype === 'message_changed') {
    const ts = e.message?.ts;
    const n = ts ? await q1<{ id: string; text: string; assignment_id: string; is_tester: boolean }>(`SELECT n.id, n.text, n.assignment_id, n.is_tester FROM qa_thread_notes n JOIN qa_assignments a ON a.id = n.assignment_id WHERE a.slack_channel = $1 AND n.ts = $2`, [e.channel, ts]) : null;
    if (!n) return 'kihagyva: nem rögzített üzenet módosult';
    await q(`UPDATE qa_thread_notes SET text = $2, edited_at = now() WHERE id = $1`, [n.id, String(e.message?.text ?? '').slice(0, 4000)]);
    await audit({ action: 'slack_note_edited', entityType: 'qa_thread_note', entityId: n.id, details: { previous: n.text.slice(0, 4000) } });
    if (n.is_tester && String(e.message?.text ?? '') !== n.text) await announceThread(n.assignment_id);
    return 'megjegyzés módosult (az előző szöveg a naplóban)';
  }
  if (e.subtype === 'message_deleted') {
    const ts = e.deleted_ts ?? e.previous_message?.ts;
    const r = ts ? await q(`UPDATE qa_thread_notes n SET deleted_at = now() FROM qa_assignments a WHERE a.id = n.assignment_id AND a.slack_channel = $1 AND n.ts = $2 RETURNING n.id`, [e.channel, ts]) : [];
    if (r.length) await audit({ action: 'slack_note_deleted', entityType: 'qa_thread_note', entityId: r[0].id });
    return r.length ? 'megjegyzés törölve jelölve' : 'kihagyva: nem rögzített üzenet törlődött';
  }
  if (e.subtype) return `kihagyva: ${e.subtype}`;
  if (!e.thread_ts || e.thread_ts === e.ts || !e.user || !e.ts) return 'kihagyva: nem QA-thread válasz';
  const a = await q1<{ id: string; tester_id: string; status: string }>(`SELECT id, tester_id, status FROM qa_assignments WHERE slack_channel = $1 AND slack_ts = $2`, [e.channel, e.thread_ts]);
  if (!a) return 'kihagyva: ismeretlen thread';
  if (a.status === 'cancelled') return 'kihagyva: visszavont feladat';
  const u = await mappedUser(e.user);
  const isTester = !!u && u.id === a.tester_id;
  await q(`INSERT INTO qa_thread_notes (assignment_id, slack_user, user_id, is_tester, text, ts) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (assignment_id, ts) DO NOTHING`,
    [a.id, e.user, u?.id ?? null, isTester, String(e.text ?? '').slice(0, 4000), e.ts]);
  if (isTester && (a.status === 'assigned' || a.status === 'in_progress')) {
    // a sorszámozott válaszok bekerülnek az űrlapba (piszkozat); pontot NEM találunk ki – ami hiányzik, arra visszakérdezünk
    await announceThread(a.id);
  }
  return isTester ? 'tesztelői megjegyzés rögzítve' : 'kiegészítő vélemény rögzítve (nem a kijelölt tesztelőé)';
}

// ---------------------------------------------------------------------------------------------
// Interakciók: gombok és modal (3 másodpercen belül válaszolni kell)
// ---------------------------------------------------------------------------------------------
type Payload = { type: string; team?: { id: string }; user?: { id: string }; channel?: { id: string }; trigger_id?: string; response_url?: string;
  actions?: { action_id: string; value?: string }[]; view?: { id?: string; callback_id?: string; private_metadata?: string; state?: { values: never } } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERR_BLOCK: [RegExp, string][] = [[/eszközt/, 'device'], [/játékidő/, 'playtimeMin'], [/build/, 'build'], [/dátuma/, 'testedOn'], [/összbenyomást/, 'overall'], [/Kritikus/, 'bugs'], [/ténylegesen/, 'flags']];

type Allowed = { error: string } | { u: { id: string; role: Role; name: string }; a: { id: string; tester_id: string; status: string; build: string; platform: string; game_name: string; slack_channel: string | null; has_story: boolean } };
async function allowedTester(p: Payload, assignmentId: string, s: SlackSettings): Promise<Allowed> {
  if (s.teamId && p.team?.id !== s.teamId) return { error: 'Ez a Slack-workspace nincs beállítva.' };
  if (!UUID.test(assignmentId)) return { error: 'Ismeretlen feladat.' };
  const u = await mappedUser(p.user?.id);
  if (!u) return { error: 'A Slack-fiókod nincs az Arctavia felhasználódhoz rendelve – szólj az adminnak, vagy használd az appot.' };
  const a = await q1<{ id: string; tester_id: string; status: string; build: string; platform: string; game_name: string; slack_channel: string | null; has_story: boolean }>(
    `SELECT a.id, a.tester_id, a.status, a.build, a.platform, g.name AS game_name, a.slack_channel, a.has_story FROM qa_assignments a JOIN games g ON g.id = a.game_id WHERE a.id = $1`, [assignmentId]);
  if (!a || a.tester_id !== u.id) return { error: 'Ezt a tesztfeladatot nem neked osztották ki. Véleményt a threadbe írhatsz.' };
  if (a.status !== 'assigned' && a.status !== 'in_progress') return { error: 'Ez a feladat már lezárult vagy be van küldve.' };
  return { u, a };
}

export async function handleInteraction(p: Payload): Promise<Record<string, unknown> | null> {
  const s = await getSlackSettings();
  await q(`INSERT INTO slack_events (id, kind, team_id, channel, slack_user, payload, processed_at, result) VALUES ($1, $2, $3, $4, $5, $6, now(), 'interakció') ON CONFLICT (id) DO NOTHING`,
    [`int:${p.trigger_id ?? p.view?.id ?? Date.now()}:${p.view?.callback_id ?? p.actions?.[0]?.action_id ?? p.type}`, `interakcio:${p.type}`, p.team?.id ?? null, p.channel?.id ?? null, p.user?.id ?? null,
      JSON.stringify({ type: p.type, action: p.actions?.[0]?.action_id, callback: p.view?.callback_id })]).catch(() => undefined);   // csak metaadat (az űrlap szövege nem)

  if (p.type === 'block_actions' && p.actions?.[0]?.action_id === 'qa_get_key') {
    // „Kulcs / build lekérése” (8.1/2): csak a kijelölt tesztelő, nyitott feladatnál; a válasz privát (ephemeral), nem marad meg a csatornában.
    // A kulcs nem kerül naplóba, outboxba, adatbázisba (a reveal csak számlál és auditál).
    if (s.channelId && p.channel?.id && p.channel.id !== s.channelId) return null;
    if (!p.response_url) return null;
    const ok = await allowedTester(p, p.actions[0].value ?? '', s);
    const say = (text: string) => slackRespond(p.response_url!, { response_type: 'ephemeral', replace_original: false, text });
    if ('error' in ok) { await say(ok.error); return null; }
    const a = (await q1<{ key_id: string | null; key_approved_at: Date | null; build_url: string; build: string }>(`SELECT key_id, key_approved_at, build_url, build FROM qa_assignments WHERE id = $1`, [ok.a.id]))!;
    let key: Awaited<ReturnType<typeof revealKey>> | null = null;
    if (a.key_id && a.key_approved_at) {
      try { key = await revealKey(ok.a.id, { id: ok.u.id, role: ok.u.role }); } catch (e) {
        if (!a.build_url) { await say((e as Error).message); return null; }
      }
    }
    if (!key && !a.build_url) {
      await say(a.key_id && !a.key_approved_at ? 'A kulcs kiadását még nem hagyták jóvá – amint az admin jóváhagyja, itt lekérheted.' : 'Ehhez a feladathoz még nincs kulcs vagy build – szólj az adminnak.');
      return null;
    }
    await audit({ userId: ok.u.id, action: 'qa_access_slack', entityType: 'qa_assignment', entityId: ok.a.id, details: { key: !!key, build: !!a.build_url } });
    await slackRespond(p.response_url, accessReply({ gameName: ok.a.game_name, key: key?.key ?? null, platform: key?.platform ?? null, expiresOn: key?.expiresOn ?? null, expired: key?.expired ?? false,
      buildUrl: a.build_url || null, build: a.build, appUrl: (s.appUrl || process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''), assignmentId: ok.a.id, keyId: key?.keyId ?? null, forGame: key?.forGame ?? null }));
    return null;
  }

  if (p.type === 'block_actions' && p.actions?.[0]?.action_id === 'qa_key_broken') {
    // „Nem működik a kulcs” (Dani 2026-12-27) – csak a kijelölt tesztelő; a válasz privát
    if (s.channelId && p.channel?.id && p.channel.id !== s.channelId) return null;
    const [id = '', keyId = ''] = (p.actions[0].value ?? '').split('|');
    const say = async (text: string) => { if (p.response_url) await slackRespond(p.response_url, { response_type: 'ephemeral', replace_original: true, text }); };
    const ok = await allowedTester(p, id, s);
    if ('error' in ok || !UUID.test(keyId)) { await say('error' in ok ? ok.error : 'Ismeretlen kulcs.'); return null; }
    try { await say((await reportBrokenKey(id, keyId, { id: ok.u.id, role: ok.u.role }, 'slack')).text); }
    catch (e) {
      if ((e as Error).name !== 'ConflictError' && !(e instanceof ConflictError)) { await say('Most nem sikerült rögzíteni – jelezd az appban, a feladat oldalán.'); throw e; }
      await say((e as Error).message);
    }
    return null;
  }

  if (p.type === 'block_actions') {
    const act = p.actions?.[0];
    if (!act || act.action_id !== 'qa_open_form') return null;   // pl. URL-gomb: csak nyugtázás
    if (s.channelId && p.channel?.id && p.channel.id !== s.channelId) return null;
    const ok = await allowedTester(p, act.value ?? '', s);
    if ('error' in ok) { if (p.response_url) await slackRespond(p.response_url, { response_type: 'ephemeral', replace_original: false, text: ok.error }); return null; }
    const draft = (await mergedDraft(ok.a.id)).data as FormDraft;   // mentett piszkozat + a threadbe írt válaszok
    const r = await slackApi('views.open', { trigger_id: p.trigger_id, view: formModal({ assignmentId: ok.a.id, gameName: ok.a.game_name, build: ok.a.build, platform: ok.a.platform, today: budapestDay(new Date()), story: ok.a.has_story }, draft) });
    if (!r.ok && p.response_url) await slackRespond(p.response_url, { response_type: 'ephemeral', replace_original: false, text: 'Az űrlap most nem nyílt meg – töltsd ki az appban („Tesztfeladat megnyitása”).' });
    return null;
  }

  if (p.type === 'view_submission' && p.view?.callback_id === 'qa_form') {
    const id = p.view.private_metadata ?? '';
    const ok = await allowedTester(p, id, s);
    if ('error' in ok) return { response_action: 'errors', errors: { [DIMENSIONS[0].key]: ok.error } };
    const draft = draftFromState(p.view.state?.values ?? ({} as never));
    const { version } = await saveDraft(id, { id: ok.u.id, role: ok.u.role }, draft, 'slack');   // menthető piszkozat
    const full = toReport(draft);
    const problems = reportProblems(full, { story: ok.a.has_story });
    if (problems.length) {
      const errors: Record<string, string> = {};
      for (const d of [...DIMENSIONS, ...(ok.a.has_story ? [STORY] : [])]) if (draft[d.key] === undefined) errors[d.key] = 'Kötelező: 0–10.';
      for (const pr of problems) { const b = ERR_BLOCK.find(([re]) => re.test(pr))?.[1]; if (b && !errors[b]) errors[b] = pr; }
      if (!Object.keys(errors).length) errors[DIMENSIONS[0].key] = problems.join(' ');
      return { response_action: 'errors', errors };
    }
    return { response_action: 'push', view: previewModal({ assignmentId: id, gameName: ok.a.game_name, version }, full as never) };
  }

  if (p.type === 'view_submission' && p.view?.callback_id === 'qa_preview') {
    const [id = '', version = ''] = (p.view.private_metadata ?? '').split('|');
    const msg = (t: string) => ({ response_action: 'update', view: { type: 'modal', title: { type: 'plain_text', text: 'Játékteszt' }, close: { type: 'plain_text', text: 'Bezárás' }, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: t } }] } });
    const ok = await allowedTester(p, id, s);
    if ('error' in ok) return msg(ok.error);
    const d = await loadDraft(id);
    if (!d || d.updated_at.toISOString() !== version) return msg('Az űrlap közben megváltozott (pl. az appban). Nyisd meg újra az „Értékelés kitöltése” gombbal.');
    try {
      await submitReport(id, { id: ok.u.id, role: ok.u.role }, toReport(d.data as FormDraft), { source: 'slack' });
    } catch (e) {
      if (e instanceof ConflictError || (e as Error).name === 'ConflictError') return msg((e as Error).message);
      throw e;
    }
    return { response_action: 'clear' };
  }
  return null;
}

/** Meg nem adott pont – a 0 valódi pont (játszhatatlan), ezért a hiány nem lehet 0. */
const MISSING = -1;
const toReport = (d: FormDraft): ReportInput => ({
  s_gameplay: d.s_gameplay ?? MISSING, s_visual: d.s_visual ?? MISSING, s_technical: d.s_technical ?? MISSING, s_vr: d.s_vr ?? MISSING, s_unique: d.s_unique ?? MISSING, s_replay: d.s_replay ?? MISSING, s_commercial: d.s_commercial ?? MISSING, s_story: d.s_story ?? null,
  strengths: d.strengths ?? '', weaknesses: d.weaknesses ?? '', bugs: d.bugs ?? '', suggestions: d.suggestions ?? '', overall: d.overall ?? '',
  device: d.device ?? '', playtimeMin: d.playtimeMin ?? 0, build: d.build ?? '', testedOn: d.testedOn ?? '', confirmed: d.confirmed === true, critical: d.critical === true,
});
