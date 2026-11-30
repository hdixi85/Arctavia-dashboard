'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

type U = { id: string; email: string; name: string; role: 'admin' | 'member'; active: boolean };
export function UsersAdmin({ users, me }: { users: U[]; me: string }) {
  const router = useRouter();
  const [v, setV] = useState({ name: '', email: '', role: 'member' as U['role'] });
  const [shown, setShown] = useState<{ who: string; pw: string } | null>(null);
  const [err, setErr] = useState('');
  const call = async (b: unknown) => {
    setErr('');
    const r = await api<{ error?: string; tempPassword?: string }>('/api/users', 'POST', b);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült.'); return null; }
    router.refresh();
    return r.data;
  };
  return (
    <div className="stack small">
      {users.map((u) => (
        <div key={u.id} className="row" data-testid="user-row" style={{ opacity: u.active ? 1 : 0.5 }}>
          <div style={{ flex: 1, minWidth: 0 }}><b>{u.name}</b> <span className="muted">{u.email}</span>{u.role === 'admin' && <span className="badge" style={{ marginLeft: 6 }}>admin</span>}{!u.active && <span className="badge" style={{ marginLeft: 6 }}>letiltva</span>}</div>
          {u.id !== me && <>
            <button className="btn small ghost" onClick={async () => { if (!confirm(`Új ideiglenes jelszót kap: ${u.name}. A régi azonnal érvénytelen. Folytatod?`)) return; const d = await call({ type: 'reset', id: u.id }); if (d?.tempPassword) setShown({ who: u.name, pw: d.tempPassword }); }}>Új jelszó</button>
            <button className="btn small ghost" onClick={() => call({ type: 'active', id: u.id, active: !u.active })}>{u.active ? 'Letiltás' : 'Engedélyezés'}</button>
          </>}
        </div>
      ))}
      {shown && <div className="alert ok" data-testid="temp-password">Ideiglenes jelszó – <b>{shown.who}</b>: <code style={{ fontSize: 15 }}>{shown.pw}</code><br />Csak most látszik. Add át személyesen vagy telefonon (ne e-mailben); belépés után a Beállításokban cserélje le.</div>}
      <div className="lbl">Új felhasználó</div>
      <div className="grid2"><input type="text" aria-label="Név" placeholder="Név" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <input type="email" aria-label="E-mail" placeholder="nev@arctavia.games" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></div>
      <div className="row">
        <select aria-label="Szerep" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as U['role'] })} style={{ width: 'auto' }}><option value="member">Felhasználó</option><option value="admin">Admin</option></select>
        <button className="btn" disabled={!v.name.trim() || !v.email.trim()} data-testid="user-add" onClick={async () => { const d = await call({ type: 'add', ...v }); if (d?.tempPassword) { setShown({ who: v.name, pw: d.tempPassword }); setV({ name: '', email: '', role: 'member' }); } }}>Hozzáadás</button>
      </div>
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}
