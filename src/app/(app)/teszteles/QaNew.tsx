'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { InstantResult } from '@/lib/qa-instant';
import { Toggle } from '@/components/Toggle';
import { GamePicker, type PickGame } from '@/components/GamePicker';
import { instantText, warnText } from './instant-text';

type Tester = { id: string; name: string; role: string };
/** Új tesztfeladat: játék → tesztelő → Kiosztás; minden más a „Részletek” alatt, nem kötelező. */
export function QaNew({ testers, games, preset }: { testers: Tester[]; games: PickGame[]; preset: { gameId: string | null; retestOf: string | null; testerId: string | null } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const own = testers.filter((t) => t.role === 'tesztelo');
  const defTester = own.length === 1 ? own[0].id : '';                 // egyetlen tesztelőnél nem kell választani
  const urlOf = (id: string) => games.find((g) => g.id === id)?.url ?? '';
  const [v, setV] = useState({ gameId: preset.gameId ?? '', testerId: preset.testerId ?? defTester, dueOn: '', platform: '', build: '', buildUrl: urlOf(preset.gameId ?? ''), brief: '', hasStory: false });
  const pick = (id: string) => setV({ ...v, gameId: id, buildUrl: !v.buildUrl || v.buildUrl === urlOf(v.gameId) ? urlOf(id) : v.buildUrl });
  const create = async (force = false): Promise<void> => {
    setBusy(true);
    const r = await api<{ error?: string; warnings?: string[]; dueOn?: string; instant?: InstantResult }>('/api/qa', 'POST', { ...v, dueOn: v.dueOn || null, retestOf: preset.retestOf, hasStory: v.hasStory || (preset.retestOf ? undefined : false), force });
    setBusy(false);
    if (r.ok && r.data?.warnings?.length) return confirm(warnText(r.data.warnings)) ? create(true) : undefined;
    if (r.ok) {
      setMsg(`Kiosztva: ${games.find((g) => g.id === v.gameId)?.name ?? 'játék'} → ${testers.find((t) => t.id === v.testerId)?.name ?? ''}, határidő: ${r.data?.dueOn}. A tesztelő értesítést kapott.${instantText(r.data?.instant)}`);
      setV({ gameId: '', testerId: defTester, dueOn: '', platform: '', build: '', buildUrl: '', brief: '', hasStory: false });
      router.refresh();
    } else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
  return (
    <div className="stack" style={{ gap: 6 }} id="uj">
      {msg && <div className="card small" role="status" data-testid="qa-msg">{msg}</div>}
      <details className="addbox" open={!!(preset.gameId || preset.retestOf)} data-testid="qa-new-box">
        <summary className="pbtn accent">＋ Új tesztfeladat{preset.retestOf ? ' (újrateszt)' : ''}</summary>
        <div className="card stack" style={{ gap: 8, marginTop: 6 }} data-testid="qa-new">
          <div className="field"><span className="lbl">Melyik játékot?</span><GamePicker games={games} value={v.gameId} onChange={pick} testid="qa-new-game" /></div>
          <label className="field"><span className="lbl">Ki tesztelje?</span>
            <select value={v.testerId} onChange={(e) => setV({ ...v, testerId: e.target.value })} data-testid="qa-new-tester"><option value="">– válassz –</option>{testers.map((t) => <option key={t.id} value={t.id}>{t.name}{t.role === 'tesztelo' ? '' : ' (csapat)'}</option>)}</select></label>
          {!own.length && <div className="tiny muted">Még nincs Tesztelő fiók: Csapat → Új ember meghívása → szerep: Tesztelő.</div>}
          <Toggle on={v.hasStory} onChange={(on) => setV({ ...v, hasStory: on })} label="Van története a játéknak" note="Bekapcsolva a tesztelő a történetet is pontozza." testid="qa-new-story" />
          <details data-testid="qa-new-more"><summary className="small">Részletek (nem kötelező): határidő, build, leírás</summary>
            <div className="stack" style={{ gap: 8, marginTop: 8 }}>
              <div className="row" style={{ gap: 6 }}>
                <label className="field" style={{ flex: 1 }}><span className="lbl">Határidő (üresen: 3 munkanap)</span><input type="date" value={v.dueOn} onChange={(e) => setV({ ...v, dueOn: e.target.value })} data-testid="qa-new-due" /></label>
                <label className="field" style={{ flex: 1 }}><span className="lbl">Platform / eszköz</span><input type="text" value={v.platform} placeholder="pl. Quest 3" onChange={(e) => setV({ ...v, platform: e.target.value })} data-testid="qa-new-platform" /></label>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <label className="field" style={{ flex: 1 }}><span className="lbl">Build / verzió</span><input type="text" value={v.build} onChange={(e) => setV({ ...v, build: e.target.value })} data-testid="qa-new-build" /></label>
                <label className="field" style={{ flex: 2 }}><span className="lbl">Build vagy store link (csak megbízható forrás)</span><input type="text" value={v.buildUrl} placeholder="https://…" onChange={(e) => setV({ ...v, buildUrl: e.target.value })} data-testid="qa-new-url" /></label>
              </div>
              <label className="field"><span className="lbl">Mire figyeljen a tesztelő?</span>
                <textarea style={{ minHeight: 90 }} value={v.brief} onChange={(e) => setV({ ...v, brief: e.target.value })} data-testid="qa-new-brief" /></label>
              <div className="tiny muted">A tesztelő csak ezt látja: játék neve, leírás, build, link, határidő, (jóváhagyás után) a kulcs és az értékelő űrlap. Levelet, pénzügyet, tárgyalást nem.</div>
            </div>
          </details>
          {v.buildUrl && <div className="tiny muted" style={{ overflowWrap: 'anywhere' }} data-testid="qa-new-url-note">Build-link: {v.buildUrl}</div>}
          <button className="btn primary" disabled={busy || !v.gameId || !v.testerId} onClick={() => create()} data-testid="qa-new-save">Kiosztás</button>
          <div className="tiny muted">A kiosztás azonnal kimegy a Slack-csatornába a kérdésekkel. Ha Adminként osztod ki, és van szabad kulcs, a tesztelő rögtön megkapja (a kulcsot csak ő látja).</div>
        </div>
      </details>
    </div>
  );
}
