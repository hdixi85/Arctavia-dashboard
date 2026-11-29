'use client';
import { api } from '@/components/api';
export function LogoutButton() {
  return <button type="button" className="btn ghost" onClick={async () => { await api('/api/auth/logout', 'POST', {}); location.href = '/belepes'; }}>Kijelentkezés</button>;
}
