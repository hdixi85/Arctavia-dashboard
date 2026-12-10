'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { ROLE_LABEL, type Role } from '@/lib/permissions';
import { OUTBOX_KIND, OUTBOX_STATUS, RESENDABLE } from '@/lib/slack/labels';

type V = {
  settings: { channelId: string; live: boolean; paused: boolean; channelCheck: string; checkedAt: string | null; teamId: string; botUserId: string };
  tokenSet: boolean; secretSet: boolean; configured: boolean;
  users: { id: string; name: string; email: string; role: string; slack_user_id: string | null }[];
  outbox: { id: string; kind: string; status: string; game_name: string | null; tester_name: string | null; last_error: string | null; preview: string; created_at: string; sent_at: string | null }[];
  lastInbound: { at: string; result: string | null } | null; lastOutbound: string | null;
};
const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export function SlackAdmin({ v }: { v: V }) {
  const router = useRouter();
  const s = v.settings;
  const [channel, setChannel] = useState(s.channelId);
  const [map, setMap] = useState<Record<string, string>>(() => Object.fromEntries(v.users.map((u) => [u.id, u.slack_user_id ?? ''])));
  const [msg, setMsg] = useState<{ at: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async (payload: Record<string, unknown>, ok: string, at: string) => {
    setBusy(true);
    const r = await api<{ error?: string; ok?: boolean; message?: string }>('/api/settings/slack', 'POST', payload);
    setBusy(false);
    setMsg({ at, text: !r.ok ? r.data?.error ?? 'Nem sikerült.' : r.data?.message ?? ok });
    router.refresh();
  };
  const checked = s.channelCheck === 'ok';
  /** A visszajelzés ott jelenik meg, ahol a gombot megnyomták (mobilon ne a lap alján). */
  const Msg = ({ at }: { at: string }) => (msg?.at === at ? <div className="alert info small" role="status" data-testid="slack-msg">{msg.text}</div> : null);
  const mode = s.paused ? 'STOP – minden Slack-küldés szünetel' : s.live ? 'Éles – az üzenetek kimennek Slackre' : 'Próbaüzem – semmi nem megy ki, csak látod, mit küldene';

  return (
    <div className="stack" data-testid="slack-admin">
      <div className="card stack small">
        <div className="row" style={{ gap: 6 }}>
          <span className={`badge ${s.paused ? 'b-bad' : s.live ? 'b-ok' : 'b-info'}`} data-testid="slack-mode">{s.paused ? 'STOP' : s.live ? 'Éles' : 'Próbaüzem'}</span>
          <b>{mode}</b>
        </div>
        <div className="muted">A Slackbe csak a tesztfeladat megy (játék neve, platform, határidő, kijelölt tesztelő, ellenőrzött store-link). Kulcs, build-link, pénzügyi vagy szerződéses adat soha.
          A kulcsot a tesztelő az appban kapja meg. A pontozást Slackben az „Értékelés kitöltése” gombbal vagy az appban lehet beküldeni; a threadbe írt szöveg csak kiegészítő vélemény.</div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className={`badge ${v.tokenSet ? 'b-ok' : 'b-bad'}`} data-testid="slack-token">{v.tokenSet ? 'Bot-token beállítva' : 'Bot-token hiányzik'}</span>
          <span className={`badge ${v.secretSet ? 'b-ok' : 'b-bad'}`} data-testid="slack-secret">{v.secretSet ? 'Aláíró titok beállítva' : 'Aláíró titok hiányzik'}</span>
        </div>
        {!v.configured && <div className="tiny muted">A két titok a szerver beállításaiba kerül (Render → arctavia-desk és arctavia-desk-worker → Environment: <code>SLACK_BOT_TOKEN</code>, <code>SLACK_SIGNING_SECRET</code>), nem ide. Addig csak próbaüzem lehet.</div>}
        <div className="tiny muted">Utolsó kimenő üzenet: {dt(v.lastOutbound)} · utolsó beérkező Slack-esemény: {dt(v.lastInbound?.at)}</div>
      </div>

      <div className="section-title">1. Csatorna</div>
      <div className="card stack small">
        <label className="stack" style={{ gap: 4 }}>Csatorna-azonosító (Slackben: csatorna neve → Csatorna adatai → legalul, pl. C0123ABCD)
          <input value={channel} onChange={(e) => setChannel(e.target.value.trim())} placeholder="C0123ABCD" maxLength={20} data-testid="slack-channel" />
        </label>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn small" disabled={busy || channel === s.channelId} onClick={() => call({ action: 'channel', channelId: channel }, 'Csatorna mentve. Most ellenőrizd.', 'ch')} data-testid="slack-channel-save">Mentés</button>
          <button className="btn small" disabled={busy || !s.channelId} onClick={() => call({ action: 'check' }, 'Ellenőrizve.', 'ch')} data-testid="slack-check">Csatorna ellenőrzése</button>
        </div>
        <Msg at="ch" />
        {s.checkedAt && <div className={`alert ${checked ? 'ok' : 'warn'} small`} data-testid="slack-check-result">{checked ? 'A csatorna rendben.' : s.channelCheck} <span className="tiny muted">({dt(s.checkedAt)})</span></div>}
      </div>

      <div className="section-title">2. Küldés</div>
      <div className="card stack small">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {s.live
            ? <button className="btn small" disabled={busy} onClick={() => call({ action: 'live', live: false }, 'Visszakapcsolva próbaüzemre.', 'send')} data-testid="slack-live-off">Vissza próbaüzemre</button>
            : <button className="btn primary small" disabled={busy || !checked || !v.configured} onClick={() => confirm('Bekapcsolod az éles küldést? Ezután a jóváhagyott tesztfeladatok kimennek a Slack-csatornába.') && call({ action: 'live', live: true }, 'Éles küldés bekapcsolva.', 'send')} data-testid="slack-live-on">Éles küldés bekapcsolása</button>}
          {s.paused
            ? <button className="btn small" disabled={busy} onClick={() => call({ action: 'pause', paused: false }, 'A küldés folytatódik.', 'send')} data-testid="slack-resume">Folytatás</button>
            : <button className="btn ghost small" disabled={busy} onClick={() => call({ action: 'pause', paused: true }, 'STOP: a Slack-küldés szünetel.', 'send')} data-testid="slack-stop">STOP (minden Slack-küldés szüneteltetése)</button>}
          <button className="btn ghost small" disabled={busy || !s.channelId} onClick={() => confirm(s.live ? 'Küldesz egy próbaüzenetet a csatornába?' : 'Próbaüzemben ez sem megy ki, csak a listában látszik. Mehet?') && call({ action: 'test' }, 'Próbaüzenet sorba téve (kb. 15 mp).', 'send')} data-testid="slack-test">Próbaüzenet</button>
        </div>
        <Msg at="send" />
        {!checked && !s.live && <div className="tiny muted">Az éles küldés csak sikeres csatorna-ellenőrzés után kapcsolható be.</div>}
      </div>

      <div className="section-title">3. Kik ők Slackben?</div>
      <div className="card stack small" data-testid="slack-users">
        <div className="muted">A Slack-tagazonosító kell ahhoz, hogy a tesztelőt meg tudjuk említeni, és hogy csak ő tölthesse ki Slackben az értékelést (Slackben: profil → ⋮ → „Tagazonosító másolása”, pl. U0123ABCD).</div>
        {v.users.map((u) => (
          <div key={u.id} className="stack" style={{ gap: 4 }}><div className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="slack-user-row">
            <span style={{ flex: '1 1 140px' }}><b>{u.name}</b> <span className="tiny muted">{ROLE_LABEL[u.role as Role] ?? u.role}</span></span>
            <input style={{ flex: '1 1 110px', minWidth: 0 }} value={map[u.id] ?? ''} placeholder="nincs" maxLength={20} onChange={(e) => setMap({ ...map, [u.id]: e.target.value.trim() })} data-testid="slack-user-input" />
            <button className="btn ghost small" disabled={busy || (map[u.id] ?? '') === (u.slack_user_id ?? '')} onClick={() => call({ action: 'map', userId: u.id, slackUserId: map[u.id] || null }, 'Mentve.', 'u:' + u.id)}>Mentés</button>
          </div><Msg at={'u:' + u.id} /></div>
        ))}
      </div>

      <div className="section-title">Kimenő Slack-üzenetek (utolsó 25)</div>
      <div className="card stack small" data-testid="slack-outbox">
        {v.outbox.length === 0 ? <div className="muted">Még nincs.</div> : v.outbox.map((o) => (
          <details key={o.id} data-testid="slack-outbox-item">
            <summary className="row" style={{ gap: 6 }}>
              <span style={{ flex: 1 }}>{OUTBOX_KIND[o.kind] ?? o.kind}{o.game_name ? ` – ${o.game_name}` : ''}{o.tester_name ? ` (${o.tester_name})` : ''} <span className="tiny muted">{dt(o.sent_at ?? o.created_at)}</span></span>
              <span className={`badge ${o.status === 'sent' ? 'b-ok' : o.status === 'failed' || o.status === 'unknown' ? 'b-bad' : ''}`}>{OUTBOX_STATUS[o.status] ?? o.status}</span>
            </summary>
            {o.last_error && <div className="tiny muted">{o.last_error}</div>}
            {o.preview && <div className="tiny" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--panel)', padding: 6, borderRadius: 6 }} data-testid="slack-preview">{o.preview}</div>}
            {RESENDABLE.includes(o.status) && <button className="btn ghost small" disabled={busy} onClick={() => (o.status !== 'unknown' || confirm('Megnézted Slackben, hogy ez az üzenet NEM ment ki? Ha kiment, újraküldéskor duplán lesz.')) && call({ action: 'retry', id: o.id }, 'Újra sorba téve.', 'out')}>Újraküldés</button>}
          </details>
        ))}
      </div>
      <Msg at="out" />
    </div>
  );
}
