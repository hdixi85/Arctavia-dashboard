'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { fmtShort } from '@/lib/time';
import { Icon } from './Icon';

type N = { id: string; title: string; body: string; url: string; created_at: string; read_at: string | null };
export function Bell() {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<N[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = async () => { const r = await api<{ items: N[]; unread: number }>('/api/notifications'); if (r.ok) { setItems(r.data.items); setUnread(r.data.unread); } };
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  return (
    <>
      <button className="iconbtn" aria-label={`Értesítések${unread ? `, ${unread} olvasatlan` : ''}`} data-testid="bell" onClick={() => { setOpen(true); load(); }}>
        <Icon name="bell" />{unread > 0 && <span className="ibadge" data-testid="bell-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {/* a lap az oldal legfelső rétegébe kerül, nem a fejlécbe: ott az oldal tartalma rácsúszott, Safariban az aloldali fejléc elmosása be is zárta (2026-12-27) */}
      {open && createPortal(
        <div className="sheet-bg top" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Értesítések" onClick={(e) => e.stopPropagation()}>
            <div className="row"><h2>Értesítések</h2><span className="spacer" />
              {unread > 0 && <button className="btn small ghost" onClick={async () => { await api('/api/notifications/read', 'POST', {}); load(); }}>Mind olvasott</button>}
              <button className="btn small" onClick={() => setOpen(false)}>Bezárás</button></div>
            {!items?.length && <div className="empty">Nincs értesítés.</div>}
            {items?.map((n) => (
              <Link key={n.id} href={n.url || '/projektek'} className="card" style={{ textDecoration: 'none', opacity: n.read_at ? 0.6 : 1 }}
                onClick={() => { api('/api/notifications/read', 'POST', { id: n.id }); setOpen(false); }}>
                <div className="row"><span className="bold">{n.title}</span><span className="spacer" /><span className="tiny muted">{fmtShort(n.created_at)}</span></div>
                {n.body && <div className="small muted">{n.body}</div>}
              </Link>
            ))}
          </div>
        </div>, document.body)}
    </>
  );
}
