'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { GamePicker, type PickGame } from '@/components/GamePicker';
import type { InboxItem as Task, KeyListItem } from '@/lib/qa';
import type { GameTags } from '@/lib/qa-filter';
import { TagBadges } from './QaFilterBar';

type InboxItem = Task & { tags: GameTags };

const STATUS: Record<string, string> = { assigned: 'Kiosztva', in_progress: 'Folyamatban', submitted: 'Beküldve – átnézésre vár', reviewed: 'Átnézve', retest_required: 'Újrateszt kell', cancelled: 'Visszavonva' };
const KEY_STATUS: Record<string, string> = { szabad: 'Szabad', kiosztva: 'Csatolva – jóváhagyásra vár', kiadva: 'Kiadva', bevaltva: 'Beváltva', visszavonva: 'Visszavonva', hibas: 'Nem működik' };
const PLATFORMS: [string, string][] = [['steam', 'Steam'], ['meta_quest', 'Meta Quest'], ['psvr2', 'PS VR2'], ['egyeb', 'Egyéb']];
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s.length === 10 ? s + 'T12:00:00Z' : s)) : '—');
const GROUPS: [string, string[]][] = [['Folyamatban / kiosztva', ['in_progress', 'assigned']], ['Újrateszt kell', ['retest_required']], ['Átnézve', ['reviewed']], ['Visszavonva', ['cancelled']]];

/** A Slack-főüzenet állapota, ha a tesztelő nem kapta meg (átnézés 33.). */
const SLACK_BAD: Record<string, string> = { failed: 'Slack: nem ment ki', unknown: 'Slack: bizonytalan, kiment-e', skipped: 'Slack: nem ment ki', pending: 'Slack: még sorban áll', sending: 'Slack: küldés alatt' };

/** Beküldött, átnézésre váró tesztek – a Tesztelés oldal legtetején (Dani 2026-12-27: „nem látom azt, ha a tesztelő letesztelt egy játékot”). */
export function QaResults({ items }: { items: InboxItem[] }) {
  if (!items.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="qa-results">
      <div className="section-title" id="atnezes">Kész tesztek – nézd át ({items.length})</div>
      {items.map((a) => (
        <Link key={a.id} href={`/teszteles/${a.id}`} className="card small dlink stack" style={{ gap: 6 }} data-testid="qa-item">
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="badge b-ok">✓ Letesztelve</span>
            {a.score !== null && <span className="badge b-info" data-testid="qa-item-score">Tesztpont: {a.score}/100</span>}
            {a.critical && <span className="badge b-bad" data-testid="qa-item-critical">Kritikus hiba</span>}
            <TagBadges t={a.tags} />
          </div>
          <b style={{ overflowWrap: 'anywhere' }}>{a.game_name}</b>
          {a.overall && <div style={{ overflowWrap: 'anywhere' }}>„{a.overall}{a.overall.length >= 240 ? '…' : ''}”</div>}
          <div className="row tiny muted"><span>{a.tester_name}{a.submitted_at ? ` · ${day(String(a.submitted_at))}` : ''}</span><span className="spacer" /><b>Eredmény megnyitása ›</b></div>
        </Link>
      ))}
    </div>
  );
}

export function QaBoard({ inbox, empty, games, keys, presetGame }: { inbox: InboxItem[]; /** egyáltalán nincs tesztfeladat (nem csak a szűrő miatt) */ empty: boolean; games: PickGame[]; keys: KeyListItem[]; presetGame: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [k, setK] = useState({ gameId: presetGame ?? '', platform: 'steam', build: '', expiresOn: '', keys: '' });
  const addKeys = async () => {
    setBusy(true);
    const r = await api<{ error?: string; added?: number; duplicates?: number }>('/api/qa/keys', 'POST', { action: 'add', ...k, expiresOn: k.expiresOn || null });
    setBusy(false);
    if (r.ok) { setMsg(`${r.data?.added} kulcs mentve titkosítva${r.data?.duplicates ? `, ${r.data.duplicates} már szerepelt` : ''}.`); setK({ ...k, keys: '' }); router.refresh(); }
    else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
  const revoke = async (id: string) => {
    if (!confirm('Visszavonod ezt a kulcsot? A már beváltott kulcs a platformon nem feltétlenül vonható vissza.')) return;
    setBusy(true); const r = await api<{ error?: string }>('/api/qa/keys', 'POST', { action: 'revoke', keyId: id }); setBusy(false);
    setMsg(r.ok ? 'Kulcs visszavonva.' : r.data?.error ?? 'Nem sikerült.'); router.refresh();
  };
  return (
    <div className="stack" data-testid="qa-board">
      {msg && <div className="card small" role="status" data-testid="qa-msg">{msg}</div>}

      {GROUPS.map(([title, sts]) => {
        const items = inbox.filter((a) => sts.includes(a.status));
        if (!items.length) return null;
        return (
          <div key={title} className="stack" style={{ gap: 6 }} id={sts.includes('assigned') ? 'folyamatban' : undefined}>
            <div className="section-title">{title} ({items.length})</div>
            {items.map((a) => (
              <Link key={a.id} href={`/teszteles/${a.id}`} className="card small dlink stack" style={{ gap: 4 }} data-testid="qa-item">
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><span className="badge" data-testid="qa-item-status">{STATUS[a.status]}</span>
                  {a.critical && <span className="badge b-bad" data-testid="qa-item-critical">Kritikus hiba</span>}
                  {a.overdue && <span className="badge b-bad">Lejárt</span>}
                  {a.score !== null && <span className="badge b-info" data-testid="qa-item-score">Tesztpont: {a.score}/100</span>}
                  {a.auto && <span className="badge" title="Automatikus kiosztás – felülbírálható: visszavonás + új kiosztás" data-testid="qa-item-auto">AUTO</span>}
                  {a.slack_permalink && <span className="badge" title="A feladat kiment a tesztelői Slack-csatornába" data-testid="qa-item-slack">Slack</span>}
                  {(a.status === 'assigned' || a.status === 'in_progress') && SLACK_BAD[a.slack_main ?? ''] && <span className="badge b-bad" data-testid="qa-item-slack-bad">{SLACK_BAD[a.slack_main ?? '']}</span>}
                  {a.no_access && <span className="badge b-warn" data-testid="qa-item-no-access">Nincs hozzá kulcs vagy build</span>}
                  {a.source === 'slack' && <span className="tiny muted">(Slackből értékelve)</span>}</div>
                <b style={{ overflowWrap: 'anywhere' }} data-testid="qa-item-name">{a.game_name}</b>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><TagBadges t={a.tags} /></div>
                <div className="tiny muted">{a.tester_name} · határidő: {day(a.due_on)}{a.build ? ` · build: ${a.build}` : ''} · kulcs: {!a.has_key ? 'nincs' : a.key_approved ? `kiadva${a.key_hint ? ` (${a.key_hint})` : ''}` : 'jóváhagyásra vár'}</div>
              </Link>
            ))}
          </div>
        );
      })}
      {empty && <div className="card small muted">Még nincs tesztfeladat.</div>}

      {<>
        <div className="section-title" id="kulcstar">Kulcstár (Admin, Csapattag)</div>
        <div className="card stack" style={{ gap: 8 }} data-testid="qa-keys">
          <div className="tiny muted">A kulcsok titkosítva tárolódnak. Itt csak az utolsó 4 karakter látszik; a teljes kulcsot kizárólag a kijelölt tesztelő látja, miután az Admin a feladatnál jóváhagyta a kiadást. Naplóba, értesítésbe, AI-ba nem kerül.</div>
          <div className="field"><span className="lbl">Játék</span><GamePicker games={games} value={k.gameId} onChange={(id) => setK({ ...k, gameId: id })} testid="qa-key-game" /></div>
          <div className="row" style={{ gap: 6 }}>
            <label className="field" style={{ flex: 1, minWidth: 140 }}><span className="lbl">Platform</span>
              <select value={k.platform} onChange={(e) => setK({ ...k, platform: e.target.value })} data-testid="qa-key-platform">{PLATFORMS.map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select></label>
            <label className="field" style={{ flex: 1, minWidth: 140 }}><span className="lbl">Lejárat (ha van)</span><input type="date" value={k.expiresOn} onChange={(e) => setK({ ...k, expiresOn: e.target.value })} data-testid="qa-key-exp" /></label>
          </div>
          <label className="field"><span className="lbl">Build</span><input type="text" value={k.build} onChange={(e) => setK({ ...k, build: e.target.value })} data-testid="qa-key-build" /></label>
          <label className="field"><span className="lbl">Kulcsok (soronként egy)</span>
            <textarea style={{ minHeight: 90, fontFamily: 'monospace' }} autoComplete="off" spellCheck={false} value={k.keys} onChange={(e) => setK({ ...k, keys: e.target.value })} data-testid="qa-key-text" /></label>
          <button className="btn" disabled={busy || !k.gameId || !k.keys.trim()} onClick={addKeys} data-testid="qa-key-save">Kulcsok mentése</button>
          {keys.length === 0 ? <div className="tiny muted">Még nincs kulcs.</div> : (
            <div className="stack" style={{ gap: 4 }}>
              {keys.map((x) => (
                <div key={x.id} className="row small" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="qa-key-row">
                  <span style={{ flex: 1, minWidth: 160 }}><b>{x.game_name}</b> <span className="tiny muted">{PLATFORMS.find((p) => p[0] === x.platform)?.[1]}{x.build ? ` · ${x.build}` : ''} · <code data-testid="qa-key-hint">{x.hint}</code>{x.expires_on ? ` · lejár: ${day(x.expires_on)}` : ''}{x.tester_name ? ` · ${x.tester_name}` : ''}{x.source === 'level' ? ' · levélből' : ''}</span></span>
                  <span className={`badge ${x.expired ? 'b-bad' : x.status === 'szabad' ? 'b-ok' : x.status === 'hibas' ? 'b-bad' : ''}`}>{x.expired && x.status === 'szabad' ? 'Lejárt' : KEY_STATUS[x.status]}</span>
                  {x.status !== 'visszavonva' && x.status !== 'hibas' && <button className="btn ghost small" disabled={busy} onClick={() => revoke(x.id)} data-testid="qa-key-revoke">Visszavonás</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </>}
    </div>
  );
}
