'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import { Icon } from '@/components/Icon';

type View = { href: string; label: string; active: boolean; testid: string };

/**
 * A Levelek lista feje (a minta „2 új megkeresés ˅” sora): nézetválasztó (Új / Folyamatban / Lezárt),
 * frissítés a postafiókból és „···” menü a ritkább oldalakhoz. Funkció nem változott, csak a helye.
 */
export function MailHead({ title, views }: { title: string; views: View[] }) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  // a lenyíló menük (nézetválasztó, „···”) bezárulnak, ha mellé koppintasz vagy Esc-et nyomsz
  useEffect(() => {
    const close = (e: Event) => document.querySelectorAll('details.viewpick[open], details.moremenu[open]').forEach((d) => {
      if (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !d.contains(e.target as Node) || !!(e.target as Element).closest?.('.popmenu a, .popmenu button')) d.removeAttribute('open');
    });
    document.addEventListener('click', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', close); };
  }, []);
  const sync = async () => {
    setSyncing(true); setMsg('');
    const r = await api<{ error?: string; busy?: boolean; limited?: boolean; newMessages?: number }>('/api/sync', 'POST', {});
    setSyncing(false);
    setMsg(!r.ok ? (r.data?.error ?? 'A frissítés nem sikerült.') : r.data.busy ? 'Épp fut egy frissítés a háttérben – pár másodperc múlva nézd újra.'
      : r.data.limited ? 'A Google átmenetileg lassításra kért; a többi levél pár percen belül magától bejön.' : `Kész – ${r.data.newMessages ?? 0} új levél.`);
    router.refresh();
  };
  return (
    <div className="mailhead">
      <div className="mailhead-row">
        <details className="viewpick">
          <summary data-testid="view-pick">{title}<Icon name="down" size={17} stroke={2} /></summary>
          <nav className="popmenu" aria-label="Nézetek">
            {views.map((v) => <Link key={v.href} href={v.href} aria-current={v.active ? 'page' : undefined} data-testid={v.testid}>{v.label}</Link>)}
          </nav>
        </details>
        <span className="spacer" />
        <button className="iconbtn" disabled={syncing} onClick={sync} aria-label="Frissítés a postafiókból" title="Frissítés a postafiókból">
          <Icon name="refresh" size={21} /><span className="sr">{syncing ? 'Frissítés…' : 'Frissítés'}</span>
        </button>
        <details className="moremenu">
          <summary className="iconbtn" aria-label="További oldalak" title="További oldalak"><Icon name="more" size={22} /></summary>
          <nav className="popmenu right" aria-label="További oldalak">
            <Link href="/levelek/onallosag">Önálló válaszolás</Link>
            <Link href="/levelek/szabalyok">Válaszszabályok</Link>
            <Link href="/levelek?f=dontes">Csak a válaszra várók</Link>
            <Link href="/levelek?f=kesobbre">Későbbre</Link>
            <Link href="/levelek?f=spam">Spam-ellenőrzés</Link>
            <Link href="/levelek?f=tajekoztato">Elrejtett (hírlevél, kéretlen)</Link>
            <Link href="/levelek?f=osszes">Összes levél</Link>
            <Link href="/levelek?f=torolt">Törölt</Link>
          </nav>
        </details>
      </div>
      {msg && <div className="tiny muted" role="status">{msg}</div>}
    </div>
  );
}
