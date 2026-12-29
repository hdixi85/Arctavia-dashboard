import Link from 'next/link';
import { redirect } from 'next/navigation';
import { OwnRefresh } from '@/components/OwnRefresh';
import { TopBar } from '@/components/TopBar';
import { requirePageUser } from '@/lib/auth';
import { q } from '@/lib/db';
import { listImports } from '@/lib/own-data';
import { metaView } from '@/lib/meta-sales';
import { steamView } from '@/lib/steam-financial';
import { MetaAuto } from './MetaAuto';
import { OwnDataImport } from './OwnDataImport';
import { SteamAuto } from './SteamAuto';

export const dynamic = 'force-dynamic';

/** Saját havi Steam / Meta adatok importja (leírás 15.) – BIZALMAS, csak admin. */
export default async function Page() {
  const u = await requirePageUser();
  if (u.role !== 'admin') redirect('/beallitasok');
  const [imports, games, steam, meta] = await Promise.all([
    listImports(),
    q<{ id: string; name: string }>(`SELECT id, name FROM games WHERE merged_into IS NULL AND deleted_at IS NULL AND origin <> 'versenytars' ORDER BY name LIMIT 500`),
    steamView(),
    metaView(),
  ]);
  return (
    <>
      <TopBar title="Saját eladási adatok" back="/beallitasok" />
      <div className="stack">
        <div className="card"><OwnRefresh /></div>
        <Link className="card small" href="/beallitasok/sajat-adatok/havi-elemzes" data-testid="monthly-link"><b>Havi elemzés →</b> <span className="tiny muted">eladás, kívánságlista és kiment tartalmak; próba bármikor, a hivatalos minden hónap 2-án (ha hétvége, az utána következő hétfőn)</span></Link>
        <SteamAuto v={JSON.parse(JSON.stringify(steam))} />
        <MetaAuto v={JSON.parse(JSON.stringify(meta))} />
        <OwnDataImport imports={JSON.parse(JSON.stringify(imports))} games={games} />
      </div>
    </>
  );
}
