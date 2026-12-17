import Link from 'next/link';
import type { EveningData, EveningReport, ReportLine } from '@/lib/evening-report';

/**
 * 🌙 Esti jelentés a Ma oldalon (Dani 2026-12-17): alapból becsukva (a Ma oldal ne legyen hosszabb); az értesítésből
 * (/ma?esti=1) nyitva jön. Az előző napok jelentései alatta, külön lenyitva. Csak a mentett adatot mutatja – semmit nem számol újra.
 */
const dayLabel = (d: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', weekday: 'short' }).format(new Date(`${d}T12:00:00Z`));
const timeLabel = (iso: string) => new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

function Lines({ items, testid }: { items: ReportLine[]; testid: string }) {
  if (!items.length) return null;
  return <ul style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid={testid}>
    {items.map((l, i) => <li key={l.href + i}><Link className="lnk" href={l.href}>{l.title}</Link>{l.note ? <span className="tiny muted"> – {l.note}</span> : null}</li>)}
  </ul>;
}

function Body({ d }: { d: EveningData }) {
  const t = d.tomorrow;
  return <div className="small" style={{ marginTop: 6 }} data-testid="evening-body">
    <div data-testid="evening-mail"><b>Ma:</b> {d.inbound} levél jött{d.pitches ? ` (${d.pitches} új játékbeküldés)` : ''}{d.informational ? `, mellette ${d.informational} hírlevél / értesítés` : ''}.
      {' '}{d.sent} levél ment ki: {d.auto} magától, {d.manual} tőletek (jóváhagyással vagy a Gmailből).</div>

    <div style={{ marginTop: 8 }}><b>Magától kiment ({d.auto})</b></div>
    {d.autoSent.length ? <Lines items={d.autoSent} testid="evening-auto" /> : <div className="tiny muted">Ma egy sem.</div>}

    <div style={{ marginTop: 8 }} data-testid="evening-decisions"><b>Rád vár: {d.decisions}</b>{d.decisions ? <span> ({[d.decisionsMail ? `${d.decisionsMail} levél` : '', d.decisionsProject ? `${d.decisionsProject} projekt-döntés` : ''].filter(Boolean).join(', ')})</span> : null}
      {d.writing ? <span className="tiny muted"> · {d.writing} levélre a Claude még ír választ</span> : null}
      {d.soon ? <span className="tiny muted"> · {d.soon} hamarosan magától kimegy</span> : null}</div>
    <Lines items={d.topDecisions} testid="evening-top" />
    {d.decisions > d.topDecisions.length && <Link href="/ma/lista/dontes" className="lnk tiny">Mind a {d.decisions} ›</Link>}

    {d.scored.n > 0 && <div style={{ marginTop: 8 }} data-testid="evening-games"><b>Új játékok:</b> {d.scored.n} kapott ma először Publisher Score-t
      {d.scored.best ? <> – a legjobb: <Link className="lnk" href={`/levelek/${d.scored.best.threadId}`}>{d.scored.best.name}</Link> ({d.scored.best.score} pont)</> : null}.</div>}

    {(d.spam.inbox > 0 || d.spam.folder > 0) && <div style={{ marginTop: 8 }} data-testid="evening-spam"><b>Spam:</b>
      {d.spam.inbox > 0 ? ` ${d.spam.inbox} beérkezett levelet jelölt ma spam-gyanúsnak a Claude.` : ''}
      {d.spam.folder > 0 ? ` A Gmail Spam mappájában ${d.spam.folder} új levél${d.spam.folderLegit ? `, ebből ${d.spam.folderLegit} lehet valódi` : ''}.` : ''}</div>}

    {d.problems.length > 0 && <div style={{ marginTop: 8 }} data-testid="evening-problems"><b className="b-bad">Gond:</b>
      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{d.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}

    <div style={{ marginTop: 8 }} data-testid="evening-tomorrow"><b>{t.label}:</b> {t.tasksTotal} esedékes feladat, {t.remindersTotal} emlékeztető
      {t.overdueTasks ? <span className="b-bad"> · {t.overdueTasks} lejárt feladat</span> : null}.</div>
    <Lines items={[...t.tasks, ...t.reminders]} testid="evening-tomorrow-list" />
    <div className="tiny muted" style={{ marginTop: 6 }}>Minden szám az adatbázisból, a jelentés készítésekor ({timeLabel(d.at)}). Levelet nem küld, semmit nem dönt el.</div>
  </div>;
}

export function EveningReportCard({ reports, open }: { reports: EveningReport[]; open?: boolean }) {
  if (!reports.length) return <div className="exec tiny muted" data-testid="evening-card">🌙 Esti jelentés: munkanapokon 18:30-kor készül – még nincs.</div>;
  const [last, ...older] = reports;
  return (
    <details className="exec" data-testid="evening-card" open={open} style={{ marginTop: 8 }}>
      <summary style={{ cursor: 'pointer' }}><b>🌙 Esti jelentés · {dayLabel(last.day)}</b><br /><span data-testid="evening-headline">{last.headline}</span> <span className="tiny lnk">Megnyitom</span></summary>
      <Body d={last.data} />
      {older.length > 0 && <details className="small" style={{ marginTop: 8 }} data-testid="evening-older">
        <summary className="lnk">Előző napok ({older.length})</summary>
        {older.map((r) => <details key={r.day} style={{ marginTop: 6 }}>
          <summary className="lnk">{dayLabel(r.day)} – {r.headline}</summary>
          <Body d={r.data} />
        </details>)}
      </details>}
    </details>
  );
}
