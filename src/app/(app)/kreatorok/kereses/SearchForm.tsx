'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { SearchRow } from '@/lib/influencers';
import { CHANNEL_LABEL, CHANNELS, HARDWARE_LABEL, type Channel, type Hardware } from '@/lib/influencers/util';

const ST: Record<string, [string, string]> = { sorban: ['Sorban / fut', 'b-info'], fut: ['Fut…', 'b-info'], kesz: ['Kész', 'b-ok'], hiba: ['Hiba', 'b-bad'], chatre_var: ['A chatre vár', 'b-warn'] };
const LANGS: [string, string][] = [['en', 'Angol'], ['hu', 'Magyar'], ['de', 'Német'], ['fr', 'Francia'], ['es', 'Spanyol'], ['ja', 'Japán']];

export function SearchForm({ items, keys, canSearch = true, external = false, games = [] }: { items: SearchRow[]; keys: { ai: boolean; youtube: boolean; twitch: boolean }; canSearch?: boolean; external?: boolean; games?: { id: string; name: string }[] }) {
  const router = useRouter();
  const [hw, setHw] = useState<Hardware>('vr');
  const [chs, setChs] = useState<Channel[]>(['youtube', 'tiktok', 'x', 'twitch', 'sajto']);
  const [lang, setLang] = useState('en');
  const [n, setN] = useState(30);
  const [refresh, setRefresh] = useState(false);
  const [game, setGame] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const running = items.some((s) => s.kind !== 'api' && (s.status === 'sorban' || s.status === 'fut'));
  return (
    <div className="stack" data-testid="inf-search">
      {!canSearch && <div className="alert info small" data-testid="inf-no-start">Új keresést (AI-költség) csak Admin vagy Csapattag indíthat – a korábbi találatokat és az adatbázist látod.</div>}
      {canSearch && <form className="card stack" style={{ gap: 8 }} onSubmit={async (e) => {
        e.preventDefault(); setErr(''); setBusy(true);
        const r = await api<{ id?: string; error?: string }>('/api/influencers', 'POST', { hardware: hw, channels: chs, language: lang, perChannel: n, refreshKnown: refresh, gameId: game || null });
        setBusy(false);
        if (r.ok && r.data.id) router.push(`/kreatorok/kereses/${r.data.id}`); else setErr(r.data?.error ?? 'Nem sikerült.');
      }}>
        {external && games.length > 0 && <label className="small stack" style={{ gap: 2 }}>Melyik játékunkhoz keressen? (nem kötelező)
          <select value={game} onChange={(e) => setGame(e.target.value)} aria-label="Játék" data-testid="inf-game"><option value="">Nincs játékhoz kötve</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
          <span className="tiny muted">Ha választasz, a Claude ehhez a játékhoz illő creatorokat keres. A találatoknál az „OK – felvesz és megkeres” gombbal kérheted, hogy írjon nekik – a levél előbb eléd kerül, és csak az „Elküldöm” gombbal megy ki.</span></label>}
        <b className="small">Célhardver</b>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          {(Object.keys(HARDWARE_LABEL) as Hardware[]).map((h) => <label key={h} className="row small" style={{ gap: 6 }}><input type="radio" name="hw" checked={hw === h} onChange={() => setHw(h)} data-testid={`inf-hw-${h}`} />{HARDWARE_LABEL[h]}</label>)}
        </div>
        <b className="small">Csatornák</b>
        <div className="chips2" role="group" aria-label="Csatornák">
          {CHANNELS.map((c) => <label key={c} className={`chip2 ${chs.includes(c) ? 'on' : ''}`} style={{ cursor: 'pointer' }}>
            <input type="checkbox" hidden checked={chs.includes(c)} onChange={(e) => setChs(e.target.checked ? [...chs, c] : chs.filter((x) => x !== c))} data-testid={`inf-ch-${c}`} />{CHANNEL_LABEL[c]}</label>)}
        </div>
        <div className="grid2">
          <label className="small stack" style={{ gap: 2 }}>Nyelv<select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Nyelv">{LANGS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="small stack" style={{ gap: 2 }}>Találat csatornánként (max.)<input type="number" min={5} max={external ? 100 : 50} value={n} onChange={(e) => setN(Number(e.target.value) || 30)} aria-label="Találat csatornánként" /></label>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} data-testid="inf-refresh" />A korábban már megtaláltakat is mutassa, frissített számokkal</label>
        <div className="tiny muted">Alapból csak új jelölteket keres: akit egy korábbi keresésben már megtalált (ugyanerre a csatornára és célhardverre), azt kihagyja, és a helyére újat keres.</div>
        {err && <div className="alert bad small" role="alert">{err}</div>}
        <button className="btn" disabled={busy || running || !chs.length} data-testid="inf-start">{running ? 'Már fut egy keresés…' : busy ? 'Rögzítés…' : external ? 'Keresés kérése (a chat futtatja)' : 'Keresés indítása'}</button>
        <div className="tiny muted">
          A netről gyűjt (webes keresés), csak forrással igazolt jelölteket. Követőszám: YouTube / Twitch – hivatalos API{keys.youtube || keys.twitch ? '' : ' (még nincs kulcs – addig a forrásban idézett szám)'};
          TikTok / Instagram / X – csak ha egy forrás szó szerint kiírja („nem hivatalos”); sajtó: olvasottság nem mérhető. Elérhetőség csak nyilvános, forrással. Senkit nem keres meg.
          {external ? ' Külső AI mód: az app nem keres és nem fizet API-t – a kérést a chat (Claude) futtatja az esti futáskor (hétköznap 19:10), vagy azonnal, ha a chatben szólsz; az eredmény magától betöltődik.'
            : keys.ai ? ' Költség: kb. 0,3–1 USD csatornánként (becslés); egy keresés néhány perc.' : ' Demó mód (nincs AI-kulcs): csak „DEMÓ” mintaadat készül.'}
        </div>
      </form>}
      <div className="sec">Korábbi keresések</div>
      {items.length === 0 && <p className="empty">Még nem volt keresés.</p>}
      {items.map((s) => {
        const [l, c] = ST[s.status] ?? [s.status, 'b-info'];
        return (
          <Link key={s.id} href={`/kreatorok/kereses/${s.id}`} className="card small dlink" data-testid="inf-past">
            <div className="row" style={{ gap: 6 }}><b style={{ flex: 1 }}>{s.kind === 'api' ? 'Mély felderítés (API) · ' : ''}{s.hardware.toUpperCase()} · {s.channels.map((x) => CHANNEL_LABEL[x] ?? x).join(', ')}</b><span className={`badge ${c}`}>{l}</span></div>
            <div className="tiny muted">{new Date(s.created_at).toLocaleString('hu-HU', { dateStyle: 'short', timeStyle: 'short' })} · {s.language} · {s.results ?? 0} találat{s.demo ? ' · DEMÓ' : ''}{Number(s.cost_usd) ? ` · ≈ $${Number(s.cost_usd).toFixed(2)}` : ''}</div>
          </Link>
        );
      })}
    </div>
  );
}
