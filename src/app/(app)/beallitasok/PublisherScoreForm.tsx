'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { AnchorKey, PsSettings } from '@/lib/publisher-score';

/** V1.8 9. Publisher Score küszöbök és mércék (csak admin). Üres mérce = a saját adatokból számolt javaslat. */
const TH = [
  ['prescreen', 'Első szűrés küszöbe – VR-játék (0–100)'], ['prescreenNonVr', 'Első szűrés küszöbe – nem VR- és ismeretlen platformú játék (0–100)'], ['midpoint', 'Félúti ellenőrzés küszöbe – emberi teszt után (0–100)'], ['final', 'Végső kapu küszöbe (0–100)'], ['trustMin', 'Minimális adatbizalom (0–100)'],
  ['automationMin', 'Automation Score küszöb (0–100)'], ['capacityHoursMonth', 'Automatizált játék: max. emberóra / hó'],
  ['premiumUsd', 'Prémium-határ: az Arctaviára jutó profit az első 12 hónapban (USD)'], ['bandPct', 'Sáv a határ körül (±%) – ebben mindig te döntesz'],
] as const;
/** Becsült eladás: eladott darab egy értékelésre (Dani 2026-12-22); csak ha saját arány nincs. */
const SPR = [['sprSteamMin', 'Steam – legalább'], ['sprSteamMax', 'Steam – legfeljebb'], ['sprQuestMin', 'Meta Quest – legalább'], ['sprQuestMax', 'Meta Quest – legfeljebb']] as const;
const AN: [AnchorKey, string, string][] = [
  ['peersPc', 'Piac mérce – PC-s hasonló játékok értékelésszáma', 'a te döntésed, 2026-12-25'],
  ['peersVr', 'Piac mérce – VR hasonló játékok értékelésszáma', 'a te döntésed, 2026-12-25; induló érték, még kevés az adat'],
  ['reviewsSteam', 'Saját közönség és korábbi játékok mérce – Steam-értékelésszám', 'saját játékaink mediánja'],
  ['reviewsQuest', 'Saját közönség mérce – Quest-értékelésszám', 'saját játékaink mediánja'],
  ['netUsdSteam', 'Megtérülés korai becslés mérce – Steam nettó (USD)', 'saját játékaink eddigi nettójának mediánja'],
  ['netUsdQuest', 'Megtérülés korai becslés mérce – Quest nettó (USD)', 'saját játékaink eddigi nettójának mediánja'],
  ['f2pNet12mUsd', 'F2P mérce – 12 havi bevétel (USD)', 'saját F2P játék még nincs – te adod meg'],
  ['wishlist', 'Wishlist mérce (darab)', 'saját Steam-játékaink kívánságlista-állománya a megjelenéskor, medián'],
  ['profitHuf', 'Prémium profil: egy jó projekt Arctavia-profitja (Ft, 12 hó)', 'te adod meg'],
  ['profitPerHourHuf', 'Automatizált profil: profit / emberóra (Ft)', 'te adod meg'],
];
const toNum = (x: string) => { const t = x.replace(/\s/g, '').replace(',', '.'); return t === '' ? null : Number(t); };
const big = (n: number | null) => (n === null ? 'nincs' : Math.round(n).toLocaleString('hu-HU'));

export function PublisherScoreForm({ s, suggested, ownGames, stats, proposals }: { s: PsSettings; suggested: Record<AnchorKey, number | null>; ownGames: { steam: number; quest: number; ratiosSteam: number; ratiosQuest: number };
  stats: { total: number; ready: number; ready_kell: number; kell: number; nem_kell: number; tovabbi: number; against: number };
  proposals?: { elfogadva: number; felulbiralva: number; magatol: number; nyitott: number } }) {
  const router = useRouter();
  const [t, setT] = useState<Record<string, string>>(Object.fromEntries([...TH, ...SPR].map(([k]) => [k, String(s[k])])));
  const [a, setA] = useState<Record<string, string>>(Object.fromEntries(AN.map(([k]) => [k, s.anchors[k] === null ? '' : String(s.anchors[k])])));
  const [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const save = async () => {
    setMsg(null);
    const th = Object.fromEntries([...TH, ...SPR].map(([k]) => [k, toNum(t[k])]));
    const an = Object.fromEntries(AN.map(([k]) => [k, toNum(a[k])]));
    if ([...Object.values(th), ...Object.values(an)].some((x) => x !== null && !Number.isFinite(x)) || Object.values(th).some((x) => x === null)) return setMsg({ t: 'bad', m: 'Csak számot írj be; a küszöbök kötelezők.' });
    const r = await api<{ error?: string }>('/api/settings/publisher-score', 'PUT', { ...th, anchors: an });
    if (!r.ok) return setMsg({ t: 'bad', m: r.data?.error ?? 'Mentés sikertelen.' });
    setMsg({ t: 'ok', m: 'Mentve. A pontokat az app néhány percen belül újraszámolja (a régi értékelés megmarad).' }); router.refresh();
  };
  return (
    <div className="stack" data-testid="ps-settings">
      <div className="small muted">Lépcsők (a te döntéseid, 2026-12-16 és 12-17): első szűrés 45 (nem VR-játéknál 50, 2026-12-25; emiatt nincs elutasítás, elutasítani csak a VR-játékok küszöbe alatt lehet), félúti ellenőrzés 60, végső kapu 80. Az első szűrés az ismert adatokból arányosan számol, ha legalább a pontok fele ismert (2026-12-25) – a leírás (V1.8 9.) egy előszűrést (60) és a végső kaput (80) írja elő. Adatbizalom 75, Automation Score 85, 2 emberóra / hó. Prémium-határ 30 000 USD ±10% (a te döntésed, 2026-12-21). A pilot eredményei alapján érdemes állítani.</div>
      {TH.map(([k, l]) => (
        <div key={k} className="field"><label htmlFor={'ps-' + k}>{l}</label>
          <input id={'ps-' + k} type="text" inputMode="decimal" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} data-testid={'ps-set-' + k} /></div>
      ))}
      <div className="lbl">Becsült eladás: hány eladott darab jut 1 értékelésre</div>
      <div className="small muted">A te számaid (2026-12-22): Steam 30–60, Meta Quest 50–75. Feltételezés, nem mért adat – amint van elég saját eladási adatunk, az app a saját arányunkat használja helyette. F2P-játéknál nem számol eladást.</div>
      {SPR.map(([k, l]) => (
        <div key={k} className="field"><label htmlFor={'ps-' + k}>{l}</label>
          <input id={'ps-' + k} type="text" inputMode="decimal" value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} data-testid={'ps-set-' + k} /></div>
      ))}
      <div className="lbl">Mércék (a 2× szint = 7,5 pont, a mércével egyező = 5, a fele = 2,5)</div>
      <div className="small muted">A két piac mérce üresen hagyva 6000 (PC) és 100 (VR). A többi üresen hagyva a saját eladási adatainkból számolt javaslatot használja (bizalmas – csak admin látja). Saját játékok: Steam {ownGames.steam} (ebből arányra alkalmas {ownGames.ratiosSteam}), Quest {ownGames.quest} (alkalmas {ownGames.ratiosQuest}). Arányra alkalmas: van eladási adat és legalább 50 értékelés.</div>
      {AN.map(([k, l, hint]) => (
        <div key={k} className="field"><label htmlFor={'psa-' + k}>{l}</label>
          <input id={'psa-' + k} type="text" inputMode="decimal" value={a[k]} placeholder={`javaslat: ${big(suggested[k])} (${hint})`} onChange={(e) => setA({ ...a, [k]: e.target.value })} data-testid={'ps-anchor-' + k} /></div>
      ))}
      <button className="btn primary" onClick={save} data-testid="ps-settings-save">Mentés</button>
      {msg && <div className={`alert ${msg.t === 'ok' ? 'ok' : 'bad'} small`}>{msg.m}</div>}
      <div className="small" data-testid="ps-stats"><b>Döntések eddig</b> (levelezésenként a legutolsó): {stats.total} – Kell {stats.kell}, Nem kell {stats.nem_kell}, További adat {stats.tovabbi}.
        {' '}Döntésre kész kártyák elfogadási aránya: {stats.ready ? `${Math.round((stats.ready_kell / stats.ready) * 100)}% (${stats.ready_kell} / ${stats.ready})` : 'még nincs'}. Kapu nélkül, felülbírálással: {stats.against}.</div>
      {proposals && <div className="small" data-testid="ps-proposal-stats"><b>Az app döntési javaslatai:</b> elfogadtad {proposals.elfogadva}, felülbíráltad {proposals.felulbiralva}, magától (24 óra után) {proposals.magatol}, most nyitott {proposals.nyitott}.
        <span className="muted"> 24 óra után magától csak „Nem kell” / „További adat” mehet, és csak a határ ±sávja alatt; „Kell”, prémium, határon, szerződés / NDA / pénz → mindig te döntesz.</span></div>}
    </div>
  );
}
