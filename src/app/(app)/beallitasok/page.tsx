import { TopBar } from '@/components/TopBar';
import { Status } from '@/components/Toggle';
import { ScoutSettings } from '@/components/settings/ScoutSettings';
import { RunningOverview, type OverviewRow } from './RunningOverview';
import { SettingsHashTab } from './SettingsHashTab';
import { Sec } from './Sec';
import { StudioLimit } from '@/components/settings/StudioLimit';
import { pubLimits } from '@/lib/studio-size';
import { getProjSettings } from '@/lib/project-score-db';
import { SCOUT_TOGGLE_KEYS } from '@/components/settings/scout-keys';
import { voiceEnabled } from '@/lib/voice/agent';
import { aiStatus } from '@/lib/ai';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { mailProvider } from '@/lib/mail';
import { quickMailStatus } from '@/lib/mail/quick-status';
import { metrics } from '@/lib/send';
import { getFinanceSettings, getSendConfig } from '@/lib/settings';
import { FinanceSettingsForm } from './FinanceSettingsForm';
import { MarketingCapForm } from './MarketingCapForm';
import { portfolioCap } from '@/lib/marketing-budget';
import { CompetitorAlertsForm } from './CompetitorAlertsForm';
import { PublisherScoreForm } from './PublisherScoreForm';
import { FxForm } from './FxForm';
import { currentFx, fxHistory } from '@/lib/fx';
import { proposalStats } from '@/lib/ps-proposal';
import { decisionStats, getPsSettings, suggestedAnchors } from '@/lib/publisher-score';
import { ownCalibration } from '@/lib/ps-data';
import { getThresholds } from '@/lib/games/competitor-alerts';
import { PushToggle } from './PushToggle';
import { HapticToggle } from './HapticToggle';
import { AutoReadToggle } from './AutoReadToggle';
import { McpPanel } from './McpPanel';
import { VoicePanel } from './VoicePanel';
import { voiceStatus } from '@/lib/voice/agent';
import { listGrants, mcpEnabled } from '@/lib/mcp/oauth';
import { autoReadMode } from '@/lib/auto-read';
import { stopsView } from '@/lib/stops';
import { FAIL_STREAK_ALERT, jobIssues, workerJobs } from '@/lib/worker-jobs';
import { StopsPanel } from './StopsPanel';
import { PasswordForm } from './PasswordForm';
import { SenderRules } from './SenderRules';
import { GmailConnect } from './GmailConnect';
import { hasArea, homeOf, ROLE_DESC, ROLE_LABEL } from '@/lib/permissions';
import { baseUrl } from '@/lib/mail/gmail-oauth';
import { corsJson, r2Missing } from '@/lib/r2';
import { dailyMax, MAX_DAILY } from '@/lib/video-publish';
import { ytClientReady, ytView } from '@/lib/youtube-account';
import { VideoSettings } from './VideoSettings';
import { headers } from 'next/headers';
import { fmtDateTime } from '@/lib/time';
import { LogoutButton } from './LogoutButton';
import { recentDecisions } from '@/lib/learning';
import { SettingsForm } from './SettingsForm';
import { AiBudget } from './AiBudget';
import { WaitingOwnersForm } from './WaitingOwnersForm';
import { waitingOwners } from '@/lib/waiting-owners';
import { assignees } from '@/lib/tasks';
import { ExternalAi } from './ExternalAi';
import { listIngestKeys } from '@/lib/ingest';
import { pendingOptoutCount } from '@/lib/optout';
import { refreshAiMode } from '@/lib/ai';
import { aiCostByPurpose, aiGuardStatus } from '@/lib/ai/budget';
import { autoAssignEnabled } from '@/lib/qa-auto';

import { uxEnabled } from '@/lib/ux';

/** Mindenkinek látszik, akinél a rögzítés be van kapcsolva: mit jegyez fel az app a használatáról. */
async function UxNote() {
  return (await uxEnabled()) ? <div className="card small muted" data-testid="ux-note">Az app feljegyzi, melyik oldalon melyik gombot nyomod meg, és sikerült-e, hogy könnyebben használható legyen. A neved nem kerül mellé, csak a szereped. Beírt szöveget, levelet, kulcsot, keresőszót soha nem ment. 90 nap után törlődik.</div> : null;
}

export const dynamic = 'force-dynamic';
/** A Beállítások fülei (Dani 2026-12-21: „egy globális beállítások, és aztán a sub agentek alatt nekik egy külön beállítás fül”). A Ma csoportnak nincs saját beállítása. */
const SET_TABS = [['altalanos', 'Általános'], ['levelezes', 'Levelezés'], ['projektek', 'Projektek'], ['marketing', 'Marketing']] as const;
type Tab = (typeof SET_TABS)[number][0];

const ACTION: Record<string, string> = {
  send_approved: 'Küldés jóváhagyva', send_succeeded: 'Küldés sikeres', send_failed: 'Küldés sikertelen', send_uncertain: 'Küldés bizonytalan (időtúllépés)',
  send_reconciled: 'Visszaellenőrzés', send_retry: 'Újrapróbálás', batch_approved: 'Kötegelt jóváhagyás', draft_edited: 'Tervezet szerkesztve',
  draft_created: 'Tervezet készült', draft_invalidated: 'Tervezet érvénytelenítve', settings_changed: 'Beállítás módosítva', waiting_owners: '„Rád vár” témák kiosztása módosítva', login: 'Belépés',
  login_failed: 'Sikertelen belépés', thread_kesobbre: 'Későbbre', thread_nem_igenyel: 'Nem igényel választ', thread_visszasorol: 'Visszasorolás',
  thread_priority: 'Prioritás felülbírálat', thread_link: 'Projekthez kapcsolás', thread_linked_auto: 'Automatikus projektkapcsolás', thread_category: 'Kategória', sync_manual: 'Kézi frissítés',
  ai_fallback: 'AI nem volt elérhető – tartalék szabályok', gmail_connected: 'Gmail csatlakoztatva', gmail_disconnected: 'Gmail leválasztva', gmail_wrong_account: 'Gmail: rossz fiók', user_created: 'Felhasználó létrehozva', user_disabled: 'Felhasználó letiltva', user_enabled: 'Felhasználó engedélyezve', user_password_reset: 'Ideiglenes jelszó kiadva', user_role_changed: 'Szerep módosítva', invitation_created: 'Meghívó készült', invitation_sent: 'Meghívó elküldve', invitation_revoked: 'Meghívó visszavonva', invitation_accepted: 'Meghívó elfogadva', first_admin_created: 'Első admin létrehozva', followup_created: 'Utánkövetés-tervezet készült', sender_rule_set: 'Feladói szabály mentve', sender_rule_removed: 'Feladói szabály törölve', password_changed: 'Jelszó módosítva',
  login_password_ok: 'Jelszó jó – kódra vár (kétlépcsős)', login_mfa_failed: 'Hibás kétlépcsős kód', login_mfa_locked: 'Kétlépcsős belépés: túl sok hibás kód', mfa_enabled: 'Kétlépcsős belépés bekapcsolva', mfa_disabled: 'Kétlépcsős belépés kikapcsolva',
  mfa_recovery_used: 'Tartalékkóddal belépés', mfa_recovery_regenerated: 'Új tartalékkódok', ux_on: 'Használat rögzítése bekapcsolva', ux_off: 'Használat rögzítése kikapcsolva', ux_decision: 'Használhatósági javaslat eldöntve', mfa_reset_by_admin: 'Kétlépcsős belépés visszaállítva (admin)', mfa_required_on: 'Kétlépcsős belépés kötelező lett', mfa_required_off: 'Kétlépcsős belépés már nem kötelező',
  optout_suggested: 'Leiratkozási kérés felismerve (javaslat)', optout_added: 'Leiratkozott cím felvéve', optout_approved: 'Leiratkozás jóváhagyva', optout_rejected: 'Leiratkozási javaslat elvetve', optout_removed: 'Leiratkozott cím levéve',
  project_created: 'Projekt létrehozva', finance_settings_changed: 'Pénzügyi beállítás módosítva', project_trashed: 'Projekt kukába', project_restored: 'Projekt visszaállítva', project_converted: 'Futó projektté alakítva', finance_saved: 'Pénzügyi elemzés mentve',
};

export default async function Page({ searchParams }: { searchParams: Promise<{ gmail?: string; f?: string; yt?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = (SET_TABS.map((t) => t[0]) as string[]).includes(sp.f ?? '') ? (sp.f as Tab) : sp.gmail ? 'levelezes' : 'altalanos';
  const user = await requirePageUser();
  // Közreműködő / Olvasó: csak a saját fiókja (a levelezés és a csapatbeállítások nem tartoznak rá)
  if (!hasArea(user, 'levelek')) return (
    <>
      <TopBar title="Beállítások" back={homeOf(user)} />
      <div className="stack">
        <div className="card small" data-testid="my-role"><b>{user.name}</b> <span className="muted">{user.email}</span><div>Szerep: <b>{ROLE_LABEL[user.role]}</b> – {ROLE_DESC[user.role]}</div></div>
        <div className="section-title">Jelszó</div>
        <div className="card"><PasswordForm /></div>
        <a className="card small row dlink" href="/beallitasok/ketlepcsos" data-testid="mfa-link">🔐 <b>Kétlépcsős belépés</b> – {user.mfa ? 'bekapcsolva' : 'kikapcsolva'}<span className="spacer" />›</a>
        {user.role === 'tesztelo' && <><div className="section-title">Értesítések</div>
        <div className="card"><PushToggle /></div>
        <div className="card"><HapticToggle /></div></>}
        <UxNote />
        <LogoutButton />
      </div>
    </>
  );
  const SOURCE: Record<string, string> = { asztalra: 'Asztalra került', futo_projekt: 'futó projekt lett', elvetve: 'elvetve', nincs_valasz: '„Nincs válasz”', visszajelzes: 'visszajelzés' };
  const admin = user.role === 'admin';
  const h = await headers();
  const redirectUri = `${baseUrl(new Request('http://x', { headers: { host: h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000', 'x-forwarded-proto': h.get('x-forwarded-proto') ?? '' } }))}/api/gmail/callback`;
  const when = (x: string | Date | null) => (x ? new Date(x).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  // 2027-01-01 (Dani: „a beallitasok gyorsan mukodik e”): csak a megnyitott fül adatai töltődnek, egyszerre. Új adatnál írd mellé, melyik fül használja;
  // a többi fülön az érték az üres alapérték (nem jelenik meg).
  const on = <T, F>(tabs: Tab[], load: () => Promise<T>, empty: F): Promise<T | F> => (tabs.includes(tab) ? load() : Promise.resolve(empty));
  const count = async (sql: string) => Number((await q<{ n: number }>(sql).catch(() => [{ n: 0 }]))[0]?.n ?? 0);
  const mailOff = { status: { provider: mailProvider().name, connected: false, account: null, detail: '' }, slow: false, problems: [] as { code: string; message: string }[] };
  const [mail, owners, people, optoutPending, cfg, m, fin, scopes, decisions, stops, wj, ai, guard, byPurpose, aiMode, ingestKeys, rules, log, jobs, scoutSources, projSettings, autoOn, qaAuto, rulesOn, arMode, voiceOn, mcpOn] = await Promise.all([
    on(['altalanos', 'levelezes'], () => quickMailStatus(tab === 'levelezes'), mailOff),
    on(['levelezes'], waitingOwners, null),
    on(['levelezes'], assignees, []),
    on(['levelezes'], pendingOptoutCount, 0),
    on(['levelezes'], getSendConfig, null),
    on(['levelezes'], () => metrics(30), null),
    on(['projektek'], getFinanceSettings, null),
    on(['levelezes'], async () => (await mailProvider().scopes?.()) ?? { modify: true, calendar: true }, { modify: true, calendar: true }),
    on(['projektek'], () => recentDecisions(20).catch(() => []), []),
    on(['altalanos'], stopsView, null),
    on(['altalanos'], workerJobs, null),
    on(['altalanos'], aiStatus, null),
    on(['altalanos'], aiGuardStatus, null),
    on(['altalanos'], () => aiCostByPurpose().catch(() => []), []),
    on(['altalanos'], async () => (admin ? refreshAiMode() : ('kulso' as const)), 'kulso' as const),
    on(['altalanos'], async () => (admin ? listIngestKeys() : []), []),
    on(['levelezes'], () => q<{ id: string; pattern: string; category: 'tajekoztato' | 'normal' }>('SELECT id, pattern, category FROM sender_rules ORDER BY pattern'), []),
    on(['altalanos'], () => q<{ at: string; action: string; entity_type: string; details: Record<string, unknown>; name: string | null }>(
      `SELECT l.at, l.action, l.entity_type, l.details, u.name FROM audit_log l LEFT JOIN users u ON u.id = l.user_id
       ${admin ? '' : `WHERE l.action NOT LIKE 'publisher%' AND l.action NOT LIKE 'sales%' AND l.action NOT LIKE 'steam_fin%' AND l.action <> 'finance_settings_changed'`}
       ORDER BY l.id DESC LIMIT 40`), []),   // a bizalmas (csak admin) döntések / eladási adat naplója Csapattagnak nem látszik (2026-12-17)
    on(['levelezes'], () => q<{ id: string; status: string; subject: string; approved_at: string; last_error: string | null; thread_id: string }>(
      `SELECT j.id, j.status, a.subject, a.approved_at, j.last_error, a.thread_id FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id
       WHERE j.status IN ('ellenorzes_alatt', 'sikertelen') ORDER BY a.approved_at DESC`), []),
    // új fülek adatai (UI 8. szakasz): felderítési források, Projekt-pont (admin), önálló témák, aktív szabályok, „Mi fut most?”
    on(['altalanos', 'projektek'], () => q<{ key: string; label: string; active: boolean; last_run_at: string | null; last_result: string; permission_note: string; enabled_at: string | null; blocked_at: string | null }>(
      `SELECT key, label, active, last_run_at, last_result, permission_note, enabled_at, blocked_at FROM scout_sources ORDER BY active DESC, key`).catch(() => []), []),
    on(['projektek'], async () => (admin ? getProjSettings().catch(() => null) : null), null),
    on(['altalanos', 'levelezes'], () => count(`SELECT count(*)::int AS n FROM autonomy_categories WHERE mode = 'auto'`), 0),
    on(['projektek'], async () => (admin ? autoAssignEnabled().catch(() => false) : false), false),
    on(['levelezes'], () => count(`SELECT count(*)::int AS n FROM reply_rules WHERE kind = 'vallalati' AND status = 'aktiv'`), 0),
    on(['altalanos', 'levelezes'], autoReadMode, 'ki' as const),
    on(['altalanos'], () => voiceEnabled().catch(() => false), false),
    on(['altalanos'], () => mcpEnabled().catch(() => false), false),
  ]);
  const { status, slow: mailSlow, problems } = mail;
  const heartbeatOld = !!wj && (!wj.heartbeat || Date.now() - new Date(wj.heartbeat).getTime() > 5 * 60_000);
  const jobProblems = !wj || !stops ? 0 : jobIssues(wj.jobs, { stopped: stops.workers.on }).length + wj.jobs.filter((j) => !!j.last_error_at && (!j.last_ok_at || new Date(j.last_error_at) >= new Date(j.last_ok_at))).length;
  const togglable = scoutSources.filter((x) => SCOUT_TOGGLE_KEYS.includes(x.key));
  const srcOn = togglable.filter((x) => x.active).length, srcBlocked = togglable.filter((x) => x.blocked_at && !x.active).length;
  const stopRow = (label: string, on: boolean): OverviewRow => ({ label, kind: on ? 'ki' : 'fut', text: on ? 'Leállítva' : 'Fut', href: '/beallitasok#veszleallitas' });
  const overview: OverviewRow[] = !stops || !ai ? [] : [
    stopRow('Levélküldés', stops.email.on), stopRow('Költés (fizetős hívások)', stops.spend.on), stopRow('Slack-üzenetek', stops.slack.on),
    { label: 'Háttérfolyamatok', kind: stops.workers.on ? 'ki' : heartbeatOld || jobProblems > 0 ? 'hiba' : 'fut', text: stops.workers.on ? 'Leállítva' : heartbeatOld ? 'Nem jelentkezik' : jobProblems > 0 ? `${jobProblems} hiba` : 'Fut', href: '/beallitasok#hatter' },
    { label: 'Levelezés (postafiók)', kind: mailSlow ? 'var' : status.connected ? 'fut' : 'hiba', text: mailSlow ? 'Nem ellenőrzött' : status.connected ? 'Él' : 'Nincs kapcsolat', href: '/beallitasok?f=levelezes#gmail' },
    { label: 'AI', kind: ai.provider === 'demo' ? 'var' : process.env.ANTHROPIC_API_KEY ? (ai.lastError ? 'hiba' : 'fut') : 'hiba', text: ai.provider === 'demo' ? 'Demó' : process.env.ANTHROPIC_API_KEY ? (ai.lastError ? 'Volt hiba' : 'Él') : 'Nincs kulcs', href: '/beallitasok#ai-keret' },
    { label: 'Önálló válaszolás', kind: autoOn > 0 ? 'fut' : 'ki', text: autoOn > 0 ? `${autoOn} téma` : 'KI', href: '/levelek/onallosag' },
    { label: 'Automatikus olvasottság', kind: arMode === 'ki' ? 'ki' : 'fut', text: arMode === 'ki' ? 'KI' : 'BE', href: '/beallitasok?f=levelezes#gmail' },
    { label: 'Felderítési források', kind: srcBlocked > 0 ? 'hiba' : srcOn > 0 ? 'fut' : 'ki', text: `${srcOn} BE · ${togglable.length - srcOn} KI${srcBlocked ? ` · ${srcBlocked} letiltva` : ''}`, href: '/beallitasok?f=projektek#forrasok' },
    { label: 'Hangasszisztens', kind: voiceOn ? 'fut' : 'ki', text: voiceOn ? 'BE' : 'KI', href: '/beallitasok#hangasszisztens' },
    { label: 'Claude-csatlakozó', kind: mcpOn ? 'fut' : 'ki', text: mcpOn ? 'BE' : 'KI', href: '/beallitasok#claude-csatlakozo' },
  ];
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  const dur = (s: number | null) => (s === null ? '—' : s < 3600 ? `${Math.round(s / 60)} perc` : `${(s / 3600).toFixed(1)} óra`);
  return (
    <>
      <TopBar title="Beállítások" back="/levelek" tabs={SET_TABS.map(([k, l]) => ({ href: `/beallitasok?f=${k}`, label: l, active: tab === k, testid: `set-tab-${k}` }))} />
      <SettingsHashTab />
      <div className="stack">
        {tab === 'altalanos' && stops && wj && ai && guard && <>
        <RunningOverview rows={overview} />
        <Sec title="Vészleállítás" id="veszleallitas" open>
        <div className="card"><StopsPanel initial={JSON.parse(JSON.stringify(stops))} isAdmin={user.role === 'admin'} /></div>
        </Sec>
        <Sec title="Kapcsolatok" open>
        <div className="card stack small">
          <div className="row"><Status kind={mailSlow ? 'var' : status.connected ? 'fut' : 'hiba'} testid="mail-conn">{mailSlow ? 'Nem ellenőrzött' : status.connected ? 'Él' : 'Nincs kapcsolat'}</Status>
            <b>Levelezés: {status.provider === 'demo' ? 'Demó postafiók' : status.provider === 'gmail' ? 'Gmail / Google Workspace' : status.provider}</b></div>
          <div className="muted">{status.detail}{status.account ? ` Fiók: ${status.account}.` : ''}</div>
          <div className="row"><Status kind={ai.provider === 'demo' ? 'var' : process.env.ANTHROPIC_API_KEY ? 'fut' : 'hiba'}>{ai.provider === 'demo' ? 'Demó' : process.env.ANTHROPIC_API_KEY ? 'Él' : 'Nincs kulcs'}</Status><b>AI: {ai.provider === 'demo' ? 'szabályalapú demó' : `Anthropic (${ai.model})`}</b></div>
          <div className="muted">{ai.detail}</div>
          <div className="muted" data-testid="ai-usage">Ebben a hónapban: {ai.month.calls} AI-hívás{ai.month.failed ? ` (${ai.month.failed} sikertelen)` : ''}, {ai.month.inTok.toLocaleString('hu-HU')} bemenő / {ai.month.outTok.toLocaleString('hu-HU')} kimenő token{ai.month.searches ? `, ${ai.month.searches} webes keresés` : ''}{ai.month.usd !== null ? `, becsült költség ≈ $${ai.month.usd.toFixed(2)} (listaár alapján)` : ''}.</div>
          {ai.lastError && <div className="alert warn">Utolsó AI-hiba: {ai.lastError}</div>}
        </div>
        </Sec>
        <Sec title="Háttérfolyamatok állapota" id="hatter" open={heartbeatOld || jobProblems > 0 || stops.workers.on} note={stops.workers.on ? <Status kind="ki">Leállítva</Status> : heartbeatOld || jobProblems > 0 ? <Status kind="hiba">Gond van</Status> : <Status kind="fut">Rendben</Status>}>
        <div className="card small stack" data-testid="worker-health" style={{ gap: 4 }}>
          <div>Háttérfeldolgozó utoljára jelentkezett: <b data-testid="worker-heartbeat">{wj.heartbeat ? when(wj.heartbeat) : 'még nem'}</b>
            {wj.heartbeat && Date.now() - new Date(wj.heartbeat).getTime() > 5 * 60_000 && <span className="b-bad"> – több mint 5 perce nem fut!</span>}
            {stops.workers.on && <span className="b-bad"> · ⛔ leállítva (csak a Gmail-beolvasás fut)</span>}</div>
          {(() => { const iss = jobIssues(wj.jobs, { stopped: stops.workers.on }); return iss.length ? <div className="alert bad" data-testid="worker-issues">
            {iss.length} feladattal gond van (elakadt: legalább 30 perce fut – a Gmail-beolvasásnál 15 –, vagy legalább {FAIL_STREAK_ALERT} egymás utáni kör hibás). Az adminok értesítést kapnak róla (a figyelő 5 percenként néz rá).</div> : null; })()}
          {wj.jobs.length === 0 ? <div className="muted">Még nincs adat (a háttérfeldolgozó első köre után jelenik meg).</div> : wj.jobs.map((j) => {
            const bad = !!j.last_error_at && (!j.last_ok_at || new Date(j.last_error_at) >= new Date(j.last_ok_at));
            const issue = jobIssues([j], { stopped: stops.workers.on })[0];
            return (
              <div key={j.name} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="worker-job" data-bad={bad ? '1' : '0'}>
                {stops.workers.on ? <Status kind="ki">Leállítva</Status> : <Status kind={bad || issue ? 'hiba' : 'fut'}>{issue?.kind === 'elakadt' ? 'Elakadt' : bad ? 'Hiba' : 'Fut'}</Status>}<b>{j.name}</b>
                {issue && <span className="b-bad tiny" data-testid="worker-job-issue">{issue.kind === 'elakadt' ? `${issue.minutes} perce fut` : `${issue.streak} egymás utáni hibás kör`}</span>}
                <span className="muted">utolsó futás {when(j.last_run_at)}{j.failures ? ` · ${j.failures} / ${j.runs} hibás kör` : ''}{j.skipped_at && stops.workers.on ? ' · szünetel' : ''}</span>
                {bad && j.last_error && <div className="tiny b-bad" style={{ flexBasis: '100%', overflowWrap: 'anywhere' }}>{j.last_error}</div>}
              </div>
            );
          })}
        </div>

        </Sec>
        <Sec title="AI-költség és keret" id="ai-keret">
        {user.role === 'admin' && <div className="card"><ExternalAi mode={aiMode} keys={JSON.parse(JSON.stringify(ingestKeys))} /></div>}
        <div className="card"><AiBudget isAdmin={user.role === 'admin'} budget={guard.budget} spent={guard.spent} pausedUntil={guard.pausedUntil} rows={byPurpose} /></div>
        </Sec>
        {user.role === 'admin' && <Sec title="Hangasszisztens (az appban)" id="hangasszisztens" note={<Status kind={voiceOn ? 'fut' : 'ki'}>{voiceOn ? 'BE' : 'KI'}</Status>}>
        <div className="card"><VoicePanel {...JSON.parse(JSON.stringify(await voiceStatus()))} /></div></Sec>}
        {user.role === 'admin' && <Sec title="Claude-csatlakozó (hangasszisztens)" id="claude-csatlakozo" note={<Status kind={mcpOn ? 'fut' : 'ki'}>{mcpOn ? 'BE' : 'KI'}</Status>}>
        <div className="card"><McpPanel on={mcpOn} grants={JSON.parse(JSON.stringify(await listGrants(user)))} url={redirectUri.replace(/\/api\/gmail\/callback$/, '/api/mcp')} isAdmin /></div></Sec>}

        {user.role === 'admin' && <><div className="section-title" id="felhasznalok">Csapat</div>
        <a className="card dlink" href="/csapat" data-testid="set-team-link">Felvétel, eltávolítás, jogosultságok: <b>Csapat</b> ›</a></>}

        <div className="section-title">Jelszó</div>
        <div className="card"><PasswordForm /></div>
        <a className="card small row dlink" href="/beallitasok/ketlepcsos" data-testid="mfa-link">🔐 <b>Kétlépcsős belépés</b> – {user.mfa ? 'bekapcsolva' : 'kikapcsolva'}<span className="spacer" />›</a>

        <div className="section-title">Értesítések</div>
        <div className="card"><PushToggle /></div>
        <div className="card"><HapticToggle /></div>

        {user.role === 'admin' ? <a className="card small row dlink" href="/beallitasok/hasznalat" data-testid="ux-link">🧭 <b>Használhatóság</b> – hol akadunk el az appban<span className="spacer" />›</a> : <UxNote />}

        <Sec title="Tevékenységnapló (legutóbbi 40)">
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="log"><thead><tr><th>Időpont</th><th>Ki</th><th>Mi</th><th>Részlet</th></tr></thead>
            <tbody>{log.map((l, i) => (
              <tr key={i}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.at)}</td><td>{l.name ?? 'rendszer'}</td><td>{ACTION[l.action] ?? l.action}</td>
                <td className="muted" style={{ minWidth: 180, maxWidth: 260, overflowWrap: 'anywhere' }}>{summarize(l.details)}</td></tr>))}
            </tbody></table>
        </div>
        </Sec>
        </>}
        {tab === 'levelezes' && owners && cfg && m && <>
        <div className="section-title" id="gmail">Gmail-kapcsolat</div>
        <div className="card"><GmailConnect provider={status.provider} connected={status.connected} account={status.account} redirect={redirectUri} result={sp.gmail}
          isAdmin={user.role === 'admin'} clientSet={!!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)} missing={[!scopes.calendar ? 'naptár (meeting)' : '', !scopes.modify ? 'olvasottság' : ''].filter(Boolean)} /></div>
        <div className="card"><AutoReadToggle mode={arMode} isAdmin={user.role === 'admin'} gmailModify={scopes.modify} /></div>
        <div className="section-title">Önálló válaszolás és szabályok</div>
        <a className="card small row dlink" href="/levelek/onallosag" data-testid="set-autonomy-link" style={{ display: 'flex' }}><span>🤖 <b>Önálló válaszolás – témák</b></span><span className="spacer" /><Status kind={autoOn > 0 ? 'fut' : 'ki'}>{autoOn > 0 ? `${autoOn} téma önálló` : 'Önálló: KI'}</Status> ›</a>
        <a className="card small row dlink" href="/levelek/szabalyok" data-testid="set-rules-link" style={{ display: 'flex' }}><span>📏 <b>Válaszszabályok</b></span><span className="spacer" /><Status kind={rulesOn > 0 ? 'fut' : 'var'}>{rulesOn} aktív</Status> ›</a>
        <div className="section-title">Küldési beállítások</div>
        <div className="card stack">
          {problems.length ? problems.map((p) => <div key={p.code} className="alert bad" role="alert">{p.message}</div>)
            : <div className="alert ok">A küldés engedélyezett: feladó {cfg.fromAddress}; Márk ({cfg.bccAddress}) {cfg.copyMode === 'cc' ? 'másolatban (CC)' : 'titkos másolatban (BCC)'}.</div>}
          <SettingsForm from={cfg.fromAddress} bcc={cfg.bccAddress} copyMode={cfg.copyMode} isAdmin={user.role === 'admin'} />
        </div>

        {user.role === 'admin' && <Sec title="Ki mit kap a „Rád vár” listában?" id="rad-var" note={<span className="muted">{Object.keys(owners).length ? `${Object.keys(owners).length} téma kiosztva` : 'minden az adminnál'}</span>}>
          <WaitingOwnersForm owners={owners} people={people} /></Sec>}
        <Sec title="Feladói szabályok (Tájékoztató)" note={<span className="muted">{rules.length} szabály</span>}>
        <div className="card"><SenderRules rules={rules} /></div>

        </Sec>
        <a className="card small row dlink" href="/beallitasok/leiratkozas" data-testid="optout-link">🚫 <b>Leiratkozott címek</b> – akiket nem keresünk{optoutPending > 0 && <span className="badge b-warn" style={{ marginLeft: 6 }} data-testid="optout-pending-count">{optoutPending} jóváhagyásra vár</span>}<span className="spacer" />›</a>

        {user.role === 'admin' && <a className="card small row dlink" href="/beallitasok/import" data-testid="import-link">📥 <b>Levelezési előzmény importja</b> – állapot, számok, hibák<span className="spacer" />›</a>}
        <div className="section-title" id="kuldesek">Ellenőrizendő küldések</div>
        {jobs.length === 0 ? <p className="muted small">Nincs ellenőrizendő vagy sikertelen küldés.</p> : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {jobs.map((j) => <li key={j.id} className="card small"><a href={`/levelek/${j.thread_id}`}><b>{j.subject}</b></a><div className="muted">{j.status === 'ellenorzes_alatt' ? 'Ellenőrzés alatt' : 'Sikertelen'} · {fmtDateTime(j.approved_at)} · {j.last_error}</div></li>)}
          </ul>
        )}

        <Sec title="Mérőszámok (utolsó 30 nap)">
        <div className="card">
          <dl className="kv">
            <dt>Jóváhagyott válaszok</dt><dd data-testid="m-approvals">{m.approvals}</dd>
            <dt>Kézi szerkesztés nélkül jóváhagyva</dt><dd data-testid="m-unedited">{pct(m.uneditedRatio)}</dd>
            <dt>Idő a jóváhagyási sorban (átlag / medián)</dt><dd>{dur(m.avgQueueSeconds)} / {dur(m.medianQueueSeconds)}</dd>
            <dt>Elakadt ügyek</dt><dd data-testid="m-stuck">{m.stuck.waitingOver3Days + m.stuck.sendProblems + m.stuck.overdueSnoozed}
              <span className="muted"> (3 napja válaszra vár: {m.stuck.waitingOver3Days}, küldési probléma: {m.stuck.sendProblems}, lejárt „Későbbre”: {m.stuck.overdueSnoozed})</span></dd>
          </dl>
        </div>

        </Sec>
        </>}
        {tab === 'projektek' && fin && <>
        <div className="section-title" id="forrasok">Felderítési források</div>
        {user.role === 'admin' && <StudioLimit {...await pubLimits().then((l) => ({ initial: l.usd, games: l.games }))} />}
        <ScoutSettings sources={JSON.parse(JSON.stringify(scoutSources))} isAdmin={user.role === 'admin'} projSettings={projSettings ? JSON.parse(JSON.stringify(projSettings)) : null} />
        {user.role === 'admin' && await (async () => {
          const cal = await ownCalibration();
          return <>
            <Sec title="Publisher Score – küszöbök és mércék" id="publisher-score">
            <div className="card"><PublisherScoreForm s={await getPsSettings()} suggested={suggestedAnchors(cal)} stats={await decisionStats()} proposals={await proposalStats()}
              ownGames={{ steam: cal.steam.games.length, quest: cal.quest.games.length, ratiosSteam: cal.steam.ratios.length, ratiosQuest: cal.quest.ratios.length }} /></div>
        </Sec>
            <Sec title="USD-árfolyam (a döntések alapdevizája)" id="arfolyam">
            <div className="card"><FxForm fx={await currentFx()} history={JSON.parse(JSON.stringify(await fxHistory(10)))} /></div>
        </Sec>
          </>;
        })()}

        {user.role === 'admin' && <>
          <Sec title="Versenytárs-jelzések" id="versenytars-jelzesek">
          <div className="card"><CompetitorAlertsForm t={await getThresholds()} /></div>
        </Sec>
        </>}

        <Sec title="Pénzügyi alapértékek és rangsor" id="penzugy">
        <div className="card"><FinanceSettingsForm s={fin} isAdmin={user.role === 'admin'} /></div>
        </Sec>
        <Sec title="Ajánló – mit tanult a döntéseitekből" id="ajanlo">
        <div className="card small stack" data-testid="decisions">
          <div className="muted">Az ajánló nem a modellt tanítja át: minden új store-linknél megkapja a legutóbbi döntéseiteket (mit tettetek az Asztalra, mit utasítottatok el), és ezekhez hasonlít. Kb. 10–20 döntés után kezd igazán hasznos lenni.</div>
          {decisions.length === 0 ? <div className="muted">Még nincs rögzített döntés.</div> : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>{decisions.map((d) => <li key={d.name}><b>{d.name}</b> – {d.outcome === 'erdekel' ? 'érdekelt' : 'elutasítottuk'} <span className="muted">({SOURCE[d.source] ?? d.source}, {fmtDateTime(d.at)})</span></li>)}</ul>
          )}
        </div>

        </Sec>
        {user.role === 'admin' && <a className="card small row dlink" href="/beallitasok/sajat-adatok" data-testid="own-data-link">📊 <b>Saját eladási adatok (Steam / Meta)</b> – havi import, bizalmas<span className="spacer" />›</a>}

        {user.role === 'admin' && <a className="card small row dlink" href="/teszteles#tesztelok" data-testid="set-qa-auto-link" style={{ display: 'flex' }}><span>🧪 <b>Tesztelés – automatikus kiosztás</b></span><span className="spacer" /><Status kind={qaAuto ? 'fut' : 'ki'}>{qaAuto ? 'BE' : 'KI'}</Status> ›</a>}
        {user.role === 'admin' && <a className="card small row dlink" href="/beallitasok/slack" data-testid="slack-link">💬 <b>Slack (játéktesztelés)</b> – csatorna, próbaüzem / éles, STOP<span className="spacer" />›</a>}
        </>}
        {tab === 'marketing' && <>
        {user.role === 'admin' && <>
          <div className="section-title" id="marketing">Marketingbüdzsé – portfólió-plafon</div>
          <div className="card"><MarketingCapForm cap={await portfolioCap()} /></div>
        </>}

        {user.role === 'admin' && <>
          <div className="section-title">Videók kitétele</div>
          <VideoSettings missing={r2Missing()} cors={corsJson(new URL(redirectUri).origin)} yt={await ytView()} ytClient={ytClientReady()} redirect={`${new URL(redirectUri).origin}/api/settings/video/youtube/callback`} result={sp.yt} daily={await dailyMax()} max={MAX_DAILY} />
        </>}

        <div className="section-title">Tartalmak és közösség</div>
        <a className="card small row dlink" href="/tartalmak/social/fiokok" data-testid="set-social-link">💬 <b>Social – fiókok</b> – aktív fiókok, átadás a Claude-nak<span className="spacer" />›</a>
        <a className="card small row dlink" href="/tartalmak" data-testid="set-content-link">🎬 <b>Tartalmak – automatikus számok</b> – YouTube, Meta, saját csatornák<span className="spacer" />›</a>
        <a className="card small row dlink" href="/kreatorok" data-testid="set-creators-link">👥 <b>Creatorlista</b> – havi frissítés (a hónap 1-jétől), kézi frissítés<span className="spacer" />›</a>
        </>}
        <LogoutButton />
      </div>
    </>
  );
}

function summarize(d: Record<string, unknown>): string {
  const parts: string[] = [];
  if (Array.isArray(d.to)) parts.push('címzett: ' + (d.to as string[]).join(', '));
  if (Array.isArray(d.bcc)) parts.push('BCC: ' + (d.bcc as string[]).join(', '));
  if (d.error) parts.push(String(d.error));
  if (d.reason) parts.push(String(d.reason));
  if (typeof d.found === 'boolean') parts.push(d.found ? 'megtalálva az elküldöttek között' : 'nem található');
  if (d.count) parts.push(`${d.count} levél`);
  return parts.join(' · ');
}

