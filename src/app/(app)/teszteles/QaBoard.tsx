'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { InstantResult } from '@/lib/qa-instant';
import { instantText } from './instant-text';
import type { InboxItem, KeyListItem } from '@/lib/qa';

const STATUS: Record<string, string> = { assigned: 'Kiosztva', in_progress: 'Folyamatban', submitted: 'Beküldve – átnézésre vár', reviewed: 'Átnézve', retest_required: 'Újrateszt kell', cancelled: 'Visszavonva' };
const KEY_STATUS: Record<string, string> = { szabad: 'Szabad', kiosztva: 'Csatolva – jóváhagyásra vár', kiadva: 'Kiadva', bevaltva: 'Beváltva', visszavonva: 'Visszavonva' };
const PLATFORMS: [string, string][] = [['steam', 'Steam'], ['meta_quest', 'Meta Quest'], ['psvr2', 'PS VR2'], ['egyeb', 'Egyéb']];
const day = (s: string | null) => (s ? new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(s.length === 10 ? s + 'T12:00:00Z' : s)) : '—');
const GROUPS: [string, string[]][] = [['Átnézésre vár', ['submitted']], ['Folyamatban / kiosztva', ['in_progress', 'assigned']], ['Újrateszt kell', ['retest_required']], ['Átnézve', ['reviewed']], ['Visszavonva', ['cancelled']]];

export function QaBoard({ inbox, testers, games, keys, admin, preset }: {
  inbox: InboxItem[]; testers: { id: string; name: string; email: string; role: string }[]; games: { id: string; name: string }[]; keys: KeyListItem[]; admin: boolean;
  preset: { gameId: string | null; retestOf: string | null; testerId: string | null };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [v, setV] = useState({ gameId: preset.gameId ?? '', testerId: preset.testerId ?? '', dueOn: '', platform: '', build: '', buildUrl: '', brief: '' });
  const [k, setK] = useState({ gameId: preset.gameId ?? '', platform: 'steam', build: '', expiresOn: '', keys: '' });
  const create = async () => {
    setBusy(true);
    const r = await api<{ error?: string; id?: string; dueOn?: string; instant?: InstantResult }>('/api/qa', 'POST', { ...v, dueOn: v.dueOn || null, retestOf: preset.retestOf });
    setBusy(false);
    if (r.ok) { setMsg(`Kiosztva, határidő: ${r.data?.dueOn}. A tesztelő értesítést kapott.${instantText(r.data?.instant)}`); setV({ ...v, testerId: '', brief: '' }); router.refresh(); }
    else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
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
  const ok = v.gameId && v.testerId;
  return (
    <div className="stack" data-testid="qa-board">
      {msg && <div className="card small" role="status" data-testid="qa-msg">{msg}</div>}

      <details className="addbox" open={!!(preset.gameId || preset.retestOf)} data-testid="qa-new-box">
      <summary className="pbtn accent">＋ Új tesztfeladat{preset.retestOf ? ' (újrateszt)' : ''}</summary>
      <div className="card stack" style={{ gap: 8, marginTop: 6 }} data-testid="qa-new">
        <label className="field"><span className="lbl">Játék</span>
          <select value={v.gameId} onChange={(e) => setV({ ...v, gameId: e.target.value })} data-testid="qa-new-game"><option value="">– válassz –</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <label className="field"><span className="lbl">Tesztelő</span>
          <select value={v.testerId} onChange={(e) => setV({ ...v, testerId: e.target.value })} data-testid="qa-new-tester"><option value="">– válassz –</option>{testers.map((t) => <option key={t.id} value={t.id}>{t.name}{t.role === 'tesztelo' ? '' : ' (csapat)'}</option>)}</select></label>
        {testers.every((t) => t.role !== 'tesztelo') && <div className="tiny muted">Még nincs Tesztelő fiók: Csapat → Új ember meghívása → szerep: Tesztelő.</div>}
        <div className="row" style={{ gap: 6 }}>
          <label className="field" style={{ flex: 1 }}><span className="lbl">Határidő (üresen: 3 munkanap)</span><input type="date" value={v.dueOn} onChange={(e) => setV({ ...v, dueOn: e.target.value })} data-testid="qa-new-due" /></label>
          <label className="field" style={{ flex: 1 }}><span className="lbl">Platform / eszköz</span><input type="text" value={v.platform} placeholder="pl. Quest 3" onChange={(e) => setV({ ...v, platform: e.target.value })} data-testid="qa-new-platform" /></label>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <label className="field" style={{ flex: 1 }}><span className="lbl">Build / verzió</span><input type="text" value={v.build} onChange={(e) => setV({ ...v, build: e.target.value })} data-testid="qa-new-build" /></label>
          <label className="field" style={{ flex: 2 }}><span className="lbl">Build vagy store link (csak megbízható forrás)</span><input type="text" value={v.buildUrl} placeholder="https://…" onChange={(e) => setV({ ...v, buildUrl: e.target.value })} data-testid="qa-new-url" /></label>
        </div>
        <label className="field"><span className="lbl">Brief a tesztelőnek (mit nézzen, mire figyeljen)</span>
          <textarea style={{ minHeight: 90 }} value={v.brief} onChange={(e) => setV({ ...v, brief: e.target.value })} data-testid="qa-new-brief" /></label>
        <div className="tiny muted">A tesztelő csak ezt látja: játék neve, brief, build, link, határidő, (jóváhagyás után) a kulcs és az értékelő űrlap. Levelet, pénzügyet, tárgyalást nem.</div>
        <div className="tiny muted">A kiosztás azonnal kimegy a Slack-csatornába a kérdésekkel. Ha Adminként osztod ki, és van szabad kulcs, a tesztelő rögtön megkapja (a kulcsot csak ő látja).</div>
        <button className="btn primary" disabled={busy || !ok} onClick={create} data-testid="qa-new-save">Kiosztás</button>
      </div>
      </details>

      {GROUPS.map(([title, sts]) => {
        const items = inbox.filter((a) => sts.includes(a.status));
        if (!items.length) return null;
        return (
          <div key={title} className="stack" style={{ gap: 6 }}>
            <div className="section-title" id={sts[0] === 'submitted' ? 'atnezes' : undefined}>{title} ({items.length})</div>
            {items.map((a) => (
              <Link key={a.id} href={`/teszteles/${a.id}`} className="card small dlink stack" style={{ gap: 4 }} data-testid="qa-item">
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b style={{ flex: 1 }}>{a.game_name}</b>
                  {a.critical && <span className="badge b-bad" data-testid="qa-item-critical">Kritikus hiba</span>}
                  {a.overdue && <span className="badge b-bad">Lejárt</span>}
                  {a.score !== null && <span className="badge b-info" data-testid="qa-item-score">Tesztpont: {a.score}/100</span>}
                  {a.auto && <span className="badge" title="Automatikus kiosztás – felülbírálható: visszavonás + új kiosztás" data-testid="qa-item-auto">AUTO</span>}
                  {a.slack_permalink && <span className="badge" title="A feladat kiment a tesztelői Slack-csatornába" data-testid="qa-item-slack">Slack</span>}
                  {a.source === 'slack' && <span className="tiny muted">(Slackből értékelve)</span>}
                  <span className="badge">{STATUS[a.status]}</span></div>
                <div className="tiny muted">{a.tester_name} · határidő: {day(a.due_on)}{a.build ? ` · build: ${a.build}` : ''} · kulcs: {!a.has_key ? 'nincs' : a.key_approved ? `kiadva${a.key_hint ? ` (${a.key_hint})` : ''}` : 'jóváhagyásra vár'}</div>
              </Link>
            ))}
          </div>
        );
      })}
      {inbox.length === 0 && <div className="card small muted">Még nincs tesztfeladat.</div>}

      {<>
        <div className="section-title" id="kulcstar">Kulcstár (Admin, Csapattag)</div>
        <div className="card stack" style={{ gap: 8 }} data-testid="qa-keys">
          <div className="tiny muted">A kulcsok titkosítva tárolódnak. Itt csak az utolsó 4 karakter látszik; a teljes kulcsot kizárólag a kijelölt tesztelő látja, miután az Admin a feladatnál jóváhagyta a kiadást. Naplóba, értesítésbe, AI-ba nem kerül.</div>
          <label className="field"><span className="lbl">Játék</span>
            <select value={k.gameId} onChange={(e) => setK({ ...k, gameId: e.target.value })} data-testid="qa-key-game"><option value="">– válassz –</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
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
                  <span className={`badge ${x.expired ? 'b-bad' : x.status === 'szabad' ? 'b-ok' : ''}`}>{x.expired && x.status === 'szabad' ? 'Lejárt' : KEY_STATUS[x.status]}</span>
                  {x.status !== 'visszavonva' && <button className="btn ghost small" disabled={busy} onClick={() => revoke(x.id)} data-testid="qa-key-revoke">Visszavonás</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      </>}
    </div>
  );
}
