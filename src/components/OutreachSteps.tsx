import Link from 'next/link';

/**
 * Mi történik az „Érdekel” után (Dani 2026-12-28: „ha ranyomok az erdekelre mi tortenik nem mutatja meg vilagossan”): négy lépés, a mostani kiemelve, alatta egy mondat.
 * Ugyanaz a sáv a döntés után a kártya helyén és az „Érdekel” listában.
 */
const STEPS = ['Érdekel', 'A Claude írja', 'Átnézed, elküldöd', 'Válaszra várunk'];
const at = (s: string) => (s === 'chatre_var' ? 1 : s === 'elkuldve' ? 3 : s === 'valaszolt' ? 4 : 2);

export function outreachText(status: string, autoAt: string | null): string {
  if (status === 'chatre_var') return 'A Claude írja a levelet. Értesítést kapsz, amikor kész – addig nem megy ki semmi.';
  if (status === 'piszkozat') return autoAt ? `A levél kész. Ha nem nyúlsz hozzá, magától kimegy: ${autoAt}.` : 'A levél kész, rád vár: magától nem megy ki.';
  if (status === 'nincs_cim') return 'A levél kész, de nincs e-mail cím – add meg a levélnél.';
  if (status === 'sorban' || status === 'kuldes_alatt') return 'Jóváhagyva, hamarosan kimegy.';
  if (status === 'elkuldve') return 'A levél kiment. Ha a fejlesztő válaszol, a játék átkerül a Játékok fülre.';
  if (status === 'valaszolt') return 'A fejlesztő válaszolt – a játék már a Játékok fülön van.';
  if (status === 'visszapattant') return 'A levél visszapattant: rossz cím. A levélnél megadhatsz másikat.';
  if (status === 'kihagyva') return 'A Claude nem írt levelet (az okot a megkeresésnél látod) – ott kérheted újra.';
  return 'A levél nem ment ki – nézd meg a levélnél, mi a gond.';
}

export function OutreachSteps({ gameId, status, autoAt = null, link = true }: { gameId: string; status: string; autoAt?: string | null; link?: boolean }) {
  const cur = at(status), bad = ['nincs_cim', 'sikertelen', 'ellenorizendo', 'visszapattant', 'kihagyva'].includes(status);
  return (
    <div className="osteps" data-testid="outreach-steps" data-status={status}>
      <ol>{STEPS.map((s, i) => <li key={s} className={i < cur ? 'done' : i === cur ? `now${bad ? ' bad' : ''}` : ''} aria-current={i === cur ? 'step' : undefined}>{i < cur ? '✓ ' : ''}{s}</li>)}</ol>
      <div className="small">{outreachText(status, autoAt)}</div>
      {link && <Link className="pbtn accent" href={`/jatekok/megkeresesek#m-${gameId}`} data-testid="outreach-open">{status === 'chatre_var' ? 'Megkeresések ›' : 'Levél megnyitása ›'}</Link>}
    </div>
  );
}
