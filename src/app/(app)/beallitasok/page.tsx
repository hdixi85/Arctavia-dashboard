import { TopBar } from '@/components/TopBar';
import { aiStatus } from '@/lib/ai';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { mailProvider } from '@/lib/mail';
import { metrics, sendConfigProblems } from '@/lib/send';
import { getFinanceSettings, getSendConfig } from '@/lib/settings';
import { FinanceSettingsForm } from './FinanceSettingsForm';
import { PushToggle } from './PushToggle';
import { fmtDateTime } from '@/lib/time';
import { LogoutButton } from './LogoutButton';
import { SettingsForm } from './SettingsForm';

export const dynamic = 'force-dynamic';

const ACTION: Record<string, string> = {
  send_approved: 'Küldés jóváhagyva', send_succeeded: 'Küldés sikeres', send_failed: 'Küldés sikertelen', send_uncertain: 'Küldés bizonytalan (időtúllépés)',
  send_reconciled: 'Visszaellenőrzés', send_retry: 'Újrapróbálás', batch_approved: 'Kötegelt jóváhagyás', draft_edited: 'Tervezet szerkesztve',
  draft_created: 'Tervezet készült', draft_invalidated: 'Tervezet érvénytelenítve', settings_changed: 'Beállítás módosítva', login: 'Belépés',
  login_failed: 'Sikertelen belépés', thread_kesobbre: 'Későbbre', thread_nem_igenyel: 'Nem igényel választ', thread_visszasorol: 'Visszasorolás',
  thread_priority: 'Prioritás felülbírálat', thread_link: 'Projekthez kapcsolás', thread_linked_auto: 'Automatikus projektkapcsolás', thread_category: 'Kategória', sync_manual: 'Kézi frissítés',
  project_created: 'Projekt létrehozva', finance_settings_changed: 'Pénzügyi beállítás módosítva', project_trashed: 'Projekt kukába', project_restored: 'Projekt visszaállítva', project_converted: 'Futó projektté alakítva', finance_saved: 'Pénzügyi elemzés mentve',
};

export default async function Page() {
  const user = await requirePageUser();
  const [status, cfg, problems, m, fin] = await Promise.all([mailProvider().status(), getSendConfig(), sendConfigProblems(), metrics(30), getFinanceSettings()]);
  const ai = aiStatus();
  const log = await q<{ at: string; action: string; entity_type: string; details: Record<string, unknown>; name: string | null }>(
    `SELECT l.at, l.action, l.entity_type, l.details, u.name FROM audit_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 40`);
  const jobs = await q<{ id: string; status: string; subject: string; approved_at: string; last_error: string | null; thread_id: string }>(
    `SELECT j.id, j.status, a.subject, a.approved_at, j.last_error, a.thread_id FROM send_jobs j JOIN send_approvals a ON a.id = j.approval_id
     WHERE j.status IN ('ellenorzes_alatt', 'sikertelen') ORDER BY a.approved_at DESC`);
  const pct = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
  const dur = (s: number | null) => (s === null ? '—' : s < 3600 ? `${Math.round(s / 60)} perc` : `${(s / 3600).toFixed(1)} óra`);
  return (
    <>
      <TopBar title="Beállítások" back="/levelek" />
      <div className="stack">
        <div className="section-title">Kapcsolatok</div>
        <div className="card stack small">
          <div className="row"><span className={`badge ${status.connected ? 'b-ok' : 'b-bad'}`}>{status.connected ? 'Él' : 'Nincs kapcsolat'}</span>
            <b>Levelezés: {status.provider === 'demo' ? 'Demó postafiók' : status.provider === 'gmail' ? 'Gmail / Google Workspace' : status.provider}</b></div>
          <div className="muted">{status.detail}{status.account ? ` Fiók: ${status.account}.` : ''}</div>
          <div className="row"><span className="badge b-info">{ai.provider === 'demo' ? 'Demó' : 'Él'}</span><b>AI: {ai.provider === 'demo' ? 'szabályalapú demó' : 'Anthropic'}</b></div>
          <div className="muted">{ai.detail}</div>
        </div>

        <div className="section-title">Küldési beállítások</div>
        <div className="card stack">
          {problems.length ? problems.map((p) => <div key={p.code} className="alert bad" role="alert">{p.message}</div>)
            : <div className="alert ok">A küldés engedélyezett: feladó {cfg.fromAddress}, BCC {cfg.bccAddress}.</div>}
          <SettingsForm from={cfg.fromAddress} bcc={cfg.bccAddress} isAdmin={user.role === 'admin'} />
        </div>

        <div className="section-title">Értesítések</div>
        <div className="card"><PushToggle /></div>

        <div className="section-title" id="penzugy">Pénzügyi alapértékek és rangsor</div>
        <div className="card"><FinanceSettingsForm s={fin} isAdmin={user.role === 'admin'} /></div>

        <div className="section-title">Mérőszámok (utolsó 30 nap)</div>
        <div className="card">
          <dl className="kv">
            <dt>Jóváhagyott válaszok</dt><dd data-testid="m-approvals">{m.approvals}</dd>
            <dt>Kézi szerkesztés nélkül jóváhagyva</dt><dd data-testid="m-unedited">{pct(m.uneditedRatio)}</dd>
            <dt>Idő a jóváhagyási sorban (átlag / medián)</dt><dd>{dur(m.avgQueueSeconds)} / {dur(m.medianQueueSeconds)}</dd>
            <dt>Elakadt ügyek</dt><dd data-testid="m-stuck">{m.stuck.waitingOver3Days + m.stuck.sendProblems + m.stuck.overdueSnoozed}
              <span className="muted"> (3 napja válaszra vár: {m.stuck.waitingOver3Days}, küldési probléma: {m.stuck.sendProblems}, lejárt „Későbbre”: {m.stuck.overdueSnoozed})</span></dd>
          </dl>
        </div>

        <div className="section-title" id="kuldesek">Ellenőrizendő küldések</div>
        {jobs.length === 0 ? <p className="muted small">Nincs ellenőrizendő vagy sikertelen küldés.</p> : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {jobs.map((j) => <li key={j.id} className="card small"><a href={`/levelek/${j.thread_id}`}><b>{j.subject}</b></a><div className="muted">{j.status === 'ellenorzes_alatt' ? 'Ellenőrzés alatt' : 'Sikertelen'} · {fmtDateTime(j.approved_at)} · {j.last_error}</div></li>)}
          </ul>
        )}

        <div className="section-title">Tevékenységnapló (legutóbbi 40)</div>
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="log"><thead><tr><th>Időpont</th><th>Ki</th><th>Mi</th><th>Részlet</th></tr></thead>
            <tbody>{log.map((l, i) => (
              <tr key={i}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.at)}</td><td>{l.name ?? 'rendszer'}</td><td>{ACTION[l.action] ?? l.action}</td>
                <td className="muted" style={{ maxWidth: 260, overflowWrap: 'anywhere' }}>{summarize(l.details)}</td></tr>))}
            </tbody></table>
        </div>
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

