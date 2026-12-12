'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { DEFAULT_QUERIES, DEFAULT_TWITCH_GAMES, DISCOVERY_TARGET } from '@/lib/influencers/discovery-util';
import { HARDWARE_LABEL, type Hardware } from '@/lib/influencers/util';

const LANGS: [string, string][] = [['en', 'Angol'], ['hu', 'Magyar'], ['de', 'Német'], ['fr', 'Francia'], ['es', 'Spanyol'], ['ja', 'Japán']];

/** Mély felderítés: a YouTube / Twitch hivatalos API-jával gyűjt jelölteket (AI és költség nélkül), célhardverenként cél-darabszámmal. */
export function DiscoveryForm({ keys, canStart, active, quota }: { keys: { youtube: boolean; twitch: boolean }; canStart: boolean; active: { id: string; hardware: string } | null;
  quota: { searches: number; units: number; xrefUnits: number; limits: { searches: number; units: number; xref: number } } }) {
  const router = useRouter();
  const [hw, setHw] = useState<Hardware>('vr');
  const [target, setTarget] = useState(DISCOVERY_TARGET.vr);
  const [queries, setQueries] = useState(DEFAULT_QUERIES.vr.join('\n'));
  const [games, setGames] = useState(DEFAULT_TWITCH_GAMES.vr.join('\n'));
  const [lang, setLang] = useState('en');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = (h: Hardware) => { setHw(h); setTarget(DISCOVERY_TARGET[h]); setQueries(DEFAULT_QUERIES[h].join('\n')); setGames(DEFAULT_TWITCH_GAMES[h].join('\n')); };
  const noKey = !keys.youtube && !keys.twitch;
  return (
    <details className="card stack" style={{ gap: 8 }} data-testid="disc">
      <summary className="small"><b>Mély felderítés – hivatalos API, ingyenes</b> <span className="tiny muted">(YouTube {keys.youtube ? '✓' : '– kulcs még nincs'} · Twitch {keys.twitch ? '✓' : '– kulcs még nincs'})</span></summary>
      <div className="tiny muted">Az app maga gyűjt jelölteket a YouTube és a Twitch hivatalos API-jával – AI és költség nélkül. YouTube: a kulcsszavakra az utolsó 90 nap videói; csak az a csatorna kerül be,
        amelynek videócíme a célhardverre utal. Twitch: a megadott játékkategóriák elmúlt havi legnézettebb VOD-jai és élő adásai. Utána hivatalos követő- és nézettségmérés,
        rangsor csatornánként, a legjobbak az Influencer-adatbázisba. Senkit nem keres meg. TikTok / Instagram / X-profiloknál a YouTube-csatornát is megkeresi (kereszthivatkozás) –
        „megerősített” csak akkor, ha a YouTube-csatorna leírása a profilra hivatkozik.</div>
      <div className="tiny" data-testid="disc-quota">Mai YouTube-keret (csendes-óceáni nap): keresés {quota.searches} / {quota.limits.searches} · mérés {quota.units} / {quota.limits.units} egység · kereszthivatkozás {quota.xrefUnits} / {quota.limits.xref} egység</div>
      {active && <div className="alert info small" data-testid="disc-active">Fut egy felderítés ({HARDWARE_LABEL[active.hardware as Hardware] ?? active.hardware}) – <Link className="lnk" href={`/kreatorok/kereses/${active.id}`}>állapot ›</Link></div>}
      {noKey && <div className="alert warn small" data-testid="disc-nokey">Ehhez YouTube-kulcs (YOUTUBE_API_KEY) vagy Twitch-kulcs (TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET) kell a Renderben (web + worker). Lépések: docs/TARTALOM-BEALLITAS.md, illetve docs/CREATOR-FELDERITES.md.</div>}
      {!canStart && <div className="tiny muted">Felderítést csak Admin vagy Csapattag indíthat.</div>}
      {canStart && <form className="stack" style={{ gap: 8 }} onSubmit={async (e) => {
        e.preventDefault(); setErr(''); setBusy(true);
        const r = await api<{ id?: string; error?: string }>('/api/influencers/felderites', 'POST', { hardware: hw, target, queries, twitchGames: games, language: lang });
        setBusy(false);
        if (r.ok && r.data.id) router.push(`/kreatorok/kereses/${r.data.id}`); else setErr(r.data?.error ?? 'Nem sikerült.');
      }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          {(Object.keys(HARDWARE_LABEL) as Hardware[]).map((h) => <label key={h} className="row small" style={{ gap: 6 }}><input type="radio" name="disc-hw" checked={hw === h} onChange={() => pick(h)} data-testid={`disc-hw-${h}`} />{HARDWARE_LABEL[h]}</label>)}
        </div>
        <div className="grid2">
          <label className="small stack" style={{ gap: 2 }}>Cél csatornánként<input type="number" min={5} max={200} value={target} onChange={(e) => setTarget(Number(e.target.value) || DISCOVERY_TARGET[hw])} data-testid="disc-target" /></label>
          <label className="small stack" style={{ gap: 2 }}>Nyelv<select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Felderítés nyelve">{LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        </div>
        <label className="small stack" style={{ gap: 2 }}>YouTube-kulcsszavak (soronként egy, legfeljebb 12)<textarea rows={4} value={queries} onChange={(e) => setQueries(e.target.value)} data-testid="disc-queries" /></label>
        <label className="small stack" style={{ gap: 2 }}>Twitch-kategóriák (soronként egy, pontos játéknév, legfeljebb 15){hw === 'pc' && <span className="tiny muted">PC-hez nincs alapérték (túl tág) – írj be hasonló játékokat, ha Twitch is kell.</span>}
          <textarea rows={3} value={games} onChange={(e) => setGames(e.target.value)} data-testid="disc-games" /></label>
        <div className="tiny muted">Az alap kulcsszavak és kategóriák csak javaslatok – írd át nyugodtan. A Twitch a nem létező kategórianevet kihagyja (jelezzük).</div>
        {err && <div className="alert bad small" role="alert" data-testid="disc-err">{err}</div>}
        <button className="btn" disabled={busy || noKey || !!active} data-testid="disc-start">{active ? 'Már fut egy felderítés…' : busy ? 'Indítás…' : 'Felderítés indítása'}</button>
      </form>}
    </details>
  );
}
