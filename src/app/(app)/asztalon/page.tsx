import { TopBar } from '@/components/TopBar';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const projects = await q<{ id: string; name: string; partner: string | null }>(
    `SELECT id, name, partner FROM projects WHERE deleted_at IS NULL AND kind = 'asztalon' ORDER BY name`);
  return (
    <>
      <TopBar title="Asztalon" />
      <div className="alert info small">Az Asztalon lista (rangsor, várható bevétel, minimum ügynöki díj, kockázati jelzés) a 2. fázisban, a játékértékelés és a piaci elemzés a 4. fázisban készül el.</div>
      <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: 12 }}>
        {projects.map((p) => <li key={p.id} className="card"><div className="bold">{p.name}</div><div className="small muted">{p.partner ?? '—'}</div></li>)}
      </ul>
    </>
  );
}
