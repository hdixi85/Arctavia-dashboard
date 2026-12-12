'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import { READER_TABS, ROLE_DESC, ROLE_LABEL, ROLES, AREA_LABEL, type Role } from '@/lib/permissions';

type U = { id: string; email: string; name: string; role: Role; tabs: string[]; active: boolean; mfa?: boolean };
type Inv = { id: string; email: string; name: string; role: Role; tabs: string[]; expires_at: string; sent_at: string | null };
const day = (s: string) => new Date(s).toLocaleDateString('hu-HU');

function TabPicker({ tabs, onChange }: { tabs: string[]; onChange: (t: string[]) => void }) {
  return (
    <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }} aria-label="Látható fülek">
      {READER_TABS.map((t) => <label key={t} className="row" style={{ gap: 4 }}><input type="checkbox" checked={tabs.includes(t)} onChange={(e) => onChange(e.target.checked ? [...tabs, t] : tabs.filter((x) => x !== t))} data-testid={`inv-tab-${t}`} />{AREA_LABEL[t]}</label>)}
    </div>
  );
}

/** Felhasználók és meghívók (csak admin): meghívó link szereppel, e-mailes küldés az info@-ról, szerepváltás, letiltás. */
export function UsersAdmin({ users, invitations, me, mfaRequired = false }: { users: U[]; invitations: Inv[]; me: string; mfaRequired?: boolean }) {
  const router = useRouter();
  const [v, setV] = useState({ name: '', email: '', role: 'csapattag' as Role, tabs: [] as string[] });
  const [made, setMade] = useState<{ id: string; token: string; link: string; who: string; email: string; external: boolean; sent: boolean } | null>(null);
  const [shown, setShown] = useState<{ who: string; pw: string } | null>(null);
  const [edit, setEdit] = useState<{ id: string; role: Role; tabs: string[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [req, setReq] = useState(mfaRequired);
  const call = async <T,>(b: unknown) => {
    setErr(''); setBusy(true);
    const r = await api<T & { error?: string }>('/api/users', 'POST', b);
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült.'); return null; }
    router.refresh();
    return r.data;
  };
  return (
    <div className="stack small" data-testid="users-admin">
      <label className="checkline" data-testid="mfa-required-row">
        <input type="checkbox" checked={req} disabled={busy} data-testid="mfa-required" onChange={async (e) => {
          const on = e.target.checked;
          if (on && !confirm('Kötelező lesz a kétlépcsős belépés mindenkinek. Aki még nem állította be, a következő oldalbetöltéskor a beállító oldalra kerül, és addig mást nem ér el. Folytatod?')) return;
          setReq(on);
          if (!(await call({ type: 'mfa_required', on }))) setReq(!on);   // hiba (pl. előbb a saját 2FA kell) → vissza
        }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>Kétlépcsős belépés kötelező a csapatnak</b> <span className="tiny muted">({users.filter((u) => u.active && u.mfa).length}/{users.filter((u) => u.active).length} aktív felhasználónál bekapcsolva)</span></span>
      </label>
      {users.map((u) => (
        <div key={u.id} className="stack" data-testid="user-row" style={{ gap: 4, opacity: u.active ? 1 : 0.5 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{u.name}</b> <span className="muted">{u.email}</span>
              <span className="badge" style={{ marginLeft: 6 }} data-testid="user-role">{ROLE_LABEL[u.role]}</span>{u.role === 'olvaso' && <span className="tiny muted"> ({u.tabs.map((t) => AREA_LABEL[t as keyof typeof AREA_LABEL] ?? t).join(', ')})</span>}
              {!u.active && <span className="badge" style={{ marginLeft: 6 }}>letiltva</span>}
              <span className="badge" style={{ marginLeft: 6 }} data-testid="user-mfa" title="Kétlépcsős belépés">{u.mfa ? '🔐 2FA' : 'nincs 2FA'}</span></div>
            {u.id !== me && <>
              <button className="btn small ghost" onClick={() => setEdit(edit?.id === u.id ? null : { id: u.id, role: u.role, tabs: u.tabs })} data-testid="user-role-edit">Szerep</button>
              <button className="btn small ghost" onClick={async () => { if (!confirm(`Új ideiglenes jelszót kap: ${u.name}. A régi azonnal érvénytelen. Folytatod?`)) return; const d = await call<{ tempPassword?: string }>({ type: 'reset', id: u.id }); if (d?.tempPassword) setShown({ who: u.name, pw: d.tempPassword }); }}>Új jelszó</button>
              {u.mfa && <button className="btn small ghost" disabled={busy} data-testid="user-mfa-reset" onClick={() => confirm(`Visszaállítod ${u.name} kétlépcsős belépését (pl. elveszett telefon)? Minden eszközről kilép, és a következő belépéskor csak jelszó kell – utána újra beállíthatja (ha kötelező, azonnal be kell állítania).`) && call({ type: 'mfa_reset', id: u.id })}>2FA visszaállítása</button>}
              <button className="btn small ghost" onClick={() => confirm(u.active ? `Letiltod: ${u.name}? Minden eszközről azonnal kilép.` : `Újra engedélyezed: ${u.name}?`) && call({ type: 'active', id: u.id, active: !u.active })}>{u.active ? 'Letiltás' : 'Engedélyezés'}</button>
            </>}
          </div>
          {edit?.id === u.id && (
            <div className="card stack" style={{ gap: 6 }}>
              <select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value as Role })} aria-label="Szerep" data-testid="user-role-select">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
              <div className="tiny muted">{ROLE_DESC[edit.role]}</div>
              {edit.role === 'olvaso' && <TabPicker tabs={edit.tabs} onChange={(tabs) => setEdit({ ...edit, tabs })} />}
              <button className="btn small" disabled={busy} onClick={async () => { if (await call({ type: 'role', id: u.id, role: edit.role, tabs: edit.tabs })) setEdit(null); }} data-testid="user-role-save">Mentés (azonnal érvényes)</button>
            </div>
          )}
        </div>
      ))}
      {shown && <div className="alert ok" data-testid="temp-password">Ideiglenes jelszó – <b>{shown.who}</b>: <code style={{ fontSize: 15 }}>{shown.pw}</code><br />Csak most látszik. Add át személyesen vagy telefonon (ne e-mailben); belépés után a Beállításokban cserélje le.</div>}

      {invitations.length > 0 && <>
        <div className="lbl">Függő meghívók</div>
        {invitations.map((i) => (
          <div key={i.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="invite-row">
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{i.name}</b> <span className="muted">{i.email}</span> <span className="badge">{ROLE_LABEL[i.role]}</span>
              <span className="tiny muted"> · érvényes: {day(i.expires_at)}-ig{i.sent_at ? ' · e-mailben elküldve' : ''}</span></span>
            <button className="btn small ghost" disabled={busy} onClick={() => confirm(`Visszavonod ${i.name} meghívóját? A link azonnal érvénytelen lesz.`) && call({ type: 'invite_revoke', id: i.id })} data-testid="invite-revoke">Visszavonás</button>
          </div>
        ))}
      </>}

      <div className="lbl">Meghívás</div>
      <div className="grid2"><input type="text" aria-label="Név" placeholder="Név" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="inv-name" />
        <input type="email" aria-label="E-mail" placeholder="nev@arctavia.games" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} data-testid="inv-email" /></div>
      <select aria-label="Szerep" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })} data-testid="inv-role">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
      <div className="tiny muted">{ROLE_LABEL[v.role]}: {ROLE_DESC[v.role]}</div>
      {v.role === 'olvaso' && <TabPicker tabs={v.tabs} onChange={(tabs) => setV({ ...v, tabs })} />}
      <button className="btn" disabled={busy || !v.name.trim() || !v.email.trim()} data-testid="inv-create" onClick={async () => {
        const d = await call<{ id: string; token: string; link: string; external: boolean }>({ type: 'invite', ...v });
        if (d) { setMade({ id: d.id, token: d.token, link: d.link, who: v.name, email: v.email, external: d.external, sent: false }); setV({ name: '', email: '', role: 'csapattag', tabs: [] }); }
      }}>Meghívó link készítése</button>
      {made && (
        <div className="alert ok stack" style={{ gap: 6 }} data-testid="inv-made">
          <div>Meghívó – <b>{made.who}</b> ({made.email}). A link 7 napig érvényes, egyszer használható, és csak erre a címre szól. <b>Csak most látszik.</b></div>
          {made.external && <div className="b-warn">Figyelem: ez nem csapat-domain (@arctavia.games) – ellenőrizd, hogy jó címre küldöd.</div>}
          <code style={{ overflowWrap: 'anywhere', fontSize: 13 }} data-testid="inv-link">{made.link}</code>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(made.link)}>Link másolása</button>
            <button className="btn small" disabled={busy || made.sent} data-testid="inv-send" onClick={async () => {
              if (!confirm(`Elküldöd a meghívót e-mailben?\n\nFeladó: info@ (az app küldő címe)\nCímzett: ${made.email}`)) return;
              if (await call({ type: 'invite_send', id: made.id, token: made.token, confirm: true })) setMade({ ...made, sent: true });
            }}>{made.sent ? 'Elküldve ✓' : 'Küldés e-mailben'}</button>
          </div>
        </div>
      )}
      {err && <div className="alert bad">{err}</div>}
    </div>
  );
}
