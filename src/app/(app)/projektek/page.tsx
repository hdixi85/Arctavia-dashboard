import { TopBar } from '@/components/TopBar';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const projects = await q<{ id: string; name: string; partner: string | null; threads: string }>(
    `SELECT p.id, p.name, p.partner, (SELECT count(*) FROM mail_threads t WHERE t.project_id = p.id) AS threads
     FROM projects p WHERE p.deleted_at IS NULL AND p.kind = 'futo' ORDER BY p.name`);
  return (
    <>
      <TopBar title="Futó projektek" />
      <div className="alert info small">A Futó projektek teljes nézete (állapot, kinél van a labda, döntések, határidők, emlékeztetők, kuka) a 2. fázisban készül el. Most a levelekhez kapcsolt projektek látszanak.</div>
      <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: 12 }}>
        {projects.map((p) => (
          <li key={p.id} className="card"><div className="bold">{p.name}</div><div className="small muted">{p.partner ?? '—'} · {p.threads} kapcsolt levélszál</div></li>
        ))}
      </ul>
    </>
  );
}
