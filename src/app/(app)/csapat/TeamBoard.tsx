'use client';
import { useRouter } from 'next/navigation';
import { Toggle } from '@/components/Toggle';
import { useState } from 'react';
import { api } from '@/components/api';
import { READER_TABS, ROLE_DESC, ROLE_LABEL, ROLES, AREA_LABEL, type Role } from '@/lib/permissions';
import { DIVISION_LABEL } from '@/lib/division-util';
import type { TeamDivision, TeamMember, Work } from '@/lib/team';

type Inv = { id: string; email: string; name: string; role: Role; tabs: string[]; expires_at: string; sent_at: string | null };
const day = (s: string) => new Date(s).toLocaleDateString('hu-HU');

function TabPicker({ tabs, onChange }: { tabs: string[]; onChange: (t: string[]) => void }) {
  return (
    <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }} aria-label="Látható fülek">
      {READER_TABS.map((t) => <label key={t} className="row" style={{ gap: 4 }}><input type="checkbox" checked={tabs.includes(t)} onChange={(e) => onChange(e.target.checked ? [...tabs, t] : tabs.filter((x) => x !== t))} data-testid={`inv-tab-${t}`} />{AREA_LABEL[t]}</label>)}
    </div>
  );
}

function WorkList({ items, href, testid }: { items: Work[]; href: (w: Work) => string; testid: string }) {
  if (!items.length) return null;
  return (
    <ul style={{ margin: 0, paddingLeft: 18 }} data-testid={testid}>
      {items.slice(0, 5).map((w) => <li key={w.id} style={{ overflowWrap: 'anywhere' }}><a href={href(w)}>{w.title}</a>{w.note && <span className="muted"> – {w.note}</span>}</li>)}
      {items.length > 5 && <li className="muted">és még {items.length - 5}</li>}
    </ul>
  );
}

/** Csapat (Dani 2026-12-23): emberek és divíziók a feladataikkal; adminnak meghívás, szerepváltás, eltávolítás, jelszó, kétlépcsős belépés. */
export function TeamBoard({ members, divisions, invitations, me, admin, mfaRequired = false }: {
  members: TeamMember[]; divisions: TeamDivision[]; invitations: Inv[]; me: string; admin: boolean; mfaRequired?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState({ name: '', email: '', role: 'csapattag' as Role, tabs: [] as string[] });
  const [made, setMade] = useState<{ id: string; token: string; link: string; who: string; email: string; external: boolean; sent: boolean } | null>(null);
  const [shown, setShown] = useState<{ who: string; pw: string } | null>(null);
  const [edit, setEdit] = useState<{ id: string; role: Role; tabs: string[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [req, setReq] = useState(mfaRequired);
  const [showGone, setShowGone] = useState(false);
  const gone = members.filter((u) => !u.active);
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
      {[...members.filter((u) => u.active), ...(admin && showGone ? gone : [])].map((u) => (
        <div key={u.id} className="card stack" data-testid="user-row" style={{ gap: 6, opacity: u.active ? 1 : 0.6 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <b style={{ flex: 1, minWidth: 140, overflowWrap: 'anywhere' }}>{u.name}{u.id === me ? ' (te)' : ''}</b>
            <span className="badge" data-testid="user-role">{ROLE_LABEL[u.role]}</span>
            {admin && <span className="badge" data-testid="user-mfa" title="Kétlépcsős belépés">{u.mfa ? '🔐 2FA' : 'nincs 2FA'}</span>}
          </div>
          <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{u.email}{u.role === 'olvaso' && <> · látja: {u.tabs.map((t) => AREA_LABEL[t as keyof typeof AREA_LABEL] ?? t).join(', ')}</>}</div>
          {u.active ? <>
            {u.missing.length > 0 && <div className="tiny b-warn" data-testid="user-missing">Hiányzik: {u.missing.join(', ')} – <a href="/teszteles#tesztelok">pótlás a Tesztelésben</a></div>}
            {u.tasks.length + u.tests.length === 0 && <div className="muted" data-testid="user-idle">Most nincs feladata.</div>}
            {u.tasks.length > 0 && <div><b>Feladatok ({u.tasks.length})</b><WorkList items={u.tasks} href={() => '/feladatok?n=ember'} testid="user-tasks" /></div>}
            {u.tests.length > 0 && <div><b>Játéktesztek ({u.tests.length})</b><WorkList items={u.tests} href={(w) => `/teszteles/${w.id}`} testid="user-tests" /></div>}
          </> : <div className="muted">Eltávolítva – nem tud belépni.</div>}
          {admin && u.id !== me && (
            <details data-testid="user-manage">
              <summary><b>Kezelés</b></summary>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {u.active && <>
                  <button className="btn small ghost" onClick={() => setEdit(edit?.id === u.id ? null : { id: u.id, role: u.role, tabs: u.tabs })} data-testid="user-role-edit">Jogosultság</button>
                  <button className="btn small ghost" disabled={busy} onClick={async () => { if (!confirm(`Új ideiglenes jelszót kap: ${u.name}. A régi azonnal érvénytelen. Folytatod?`)) return; const d = await call<{ tempPassword?: string }>({ type: 'reset', id: u.id }); if (d?.tempPassword) setShown({ who: u.name, pw: d.tempPassword }); }}>Új jelszó</button>
                  {u.mfa && <button className="btn small ghost" disabled={busy} data-testid="user-mfa-reset" onClick={() => confirm(`Visszaállítod ${u.name} kétlépcsős belépését (pl. elveszett telefon)? Minden eszközről kilép, és a következő belépéskor csak jelszó kell – utána újra beállíthatja (ha kötelező, azonnal be kell állítania).`) && call({ type: 'mfa_reset', id: u.id })}>2FA visszaállítása</button>}
                </>}
                <button className="btn small ghost" disabled={busy} data-testid="user-active" onClick={() => confirm(u.active
                  ? `Eltávolítod: ${u.name}?\n\nMinden eszközről azonnal kilép, és nem tud belépni. A korábbi munkája megmarad, és később visszaveheted.${u.tasks.length ? `\n\n${u.tasks.length} nyitott feladata újra kiosztásra vár.` : ''}${u.tests.length ? `\n\n${u.tests.length} játéktesztje nála marad – azt a Tesztelés oldalon vond vissza.` : ''}`
                  : `Visszaveszed: ${u.name}? A régi jelszavával újra beléphet (${ROLE_LABEL[u.role]}).`) && call({ type: 'active', id: u.id, active: !u.active })}>{u.active ? 'Eltávolítás' : 'Visszaveszem'}</button>
              </div>
            </details>
          )}
          {edit?.id === u.id && (
            <div className="stack" style={{ gap: 6 }}>
              <select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value as Role })} aria-label="Szerep" data-testid="user-role-select">{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
              <div className="tiny muted">{ROLE_DESC[edit.role]}</div>
              {edit.role === 'olvaso' && <TabPicker tabs={edit.tabs} onChange={(tabs) => setEdit({ ...edit, tabs })} />}
              <button className="btn small" disabled={busy} onClick={async () => { if (await call({ type: 'role', id: u.id, role: edit.role, tabs: edit.tabs })) setEdit(null); }} data-testid="user-role-save">Mentés (azonnal érvényes)</button>
            </div>
          )}
        </div>
      ))}
      {shown && <div className="alert ok" data-testid="temp-password">Ideiglenes jelszó – <b>{shown.who}</b>: <code style={{ fontSize: 15 }}>{shown.pw}</code><br />Csak most látszik. Add át személyesen vagy telefonon (ne e-mailben); belépés után a Beállításokban cserélje le.</div>}

      {admin && gone.length > 0 && <button className="btn small ghost" onClick={() => setShowGone(!showGone)} data-testid="team-gone">{showGone ? 'Eltávolítottak elrejtése' : `Eltávolítottak (${gone.length})`}</button>}

      {admin && invitations.length > 0 && <>
        <div className="lbl">Függő meghívók</div>
        {invitations.map((i) => (
          <div key={i.id} className="row" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="invite-row">
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><b>{i.name}</b> <span className="muted">{i.email}</span> <span className="badge">{ROLE_LABEL[i.role]}</span>
              <span className="tiny muted"> · érvényes: {day(i.expires_at)}-ig{i.sent_at ? ' · e-mailben elküldve' : ''}</span></span>
            <button className="btn small ghost" disabled={busy} onClick={() => confirm(`Visszavonod ${i.name} meghívóját? A link azonnal érvénytelen lesz.`) && call({ type: 'invite_revoke', id: i.id })} data-testid="invite-revoke">Visszavonás</button>
          </div>
        ))}
      </>}

      {admin && <details className="card" data-testid="team-invite">
      <summary><b>＋ Új ember meghívása</b></summary>
      <div className="stack" style={{ marginTop: 8 }}>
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
      </div></details>}
      {err && <div className="alert bad" role="alert" data-testid="team-error">{err}</div>}

      <div className="mailgroup-h">Divíziók (a Claude)</div>
      {divisions.map((d) => (
        <div key={d.division} className="card stack" style={{ gap: 6 }} data-testid={`team-division-${d.division}`}>
          <b>{DIVISION_LABEL[d.division]} ({d.tasks.length})</b>
          {d.tasks.length ? <WorkList items={d.tasks} href={() => '/feladatok?n=divizio'} testid="division-tasks" /> : <div className="muted">Most nincs feladata.</div>}
        </div>
      ))}
      {admin && <>
      <div className="mailgroup-h">Belépés</div>
      <Toggle rowTestid="mfa-required-row" testid="mfa-required" busy={busy} on={req} label="Kétlépcsős belépés kötelező a csapatnak"
        note={<>{members.filter((u) => u.active && u.mfa).length}/{members.filter((u) => u.active).length} aktív felhasználónál bekapcsolva</>}
        onChange={async (on) => {
          if (on && !confirm('Kötelező lesz a kétlépcsős belépés mindenkinek. Aki még nem állította be, a következő oldalbetöltéskor a beállító oldalra kerül, és addig mást nem ér el. Folytatod?')) return;
          setReq(on);
          if (!(await call({ type: 'mfa_required', on }))) setReq(!on);   // hiba (pl. előbb a saját 2FA kell) → vissza
        }} />
      </>}
    </div>
  );
}
