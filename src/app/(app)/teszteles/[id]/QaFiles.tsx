'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';

/** QA 2. rész: képernyőképek + videó- / hibajegy-linkek az értékeléshez (V1.8 8.). Feltölteni csak a kijelölt tesztelő tud, amíg a feladat nyitott. */
type F = { id: string; kind: 'kep' | 'video' | 'hibajegy'; name: string; size: number; url: string; note: string; uploader: string | null };
const KIND: Record<F['kind'], string> = { kep: 'Kép', video: 'Videó', hibajegy: 'Hibajegy' };
const MAX = 2 * 1024 * 1024;

export function QaFiles({ assignmentId, files, canEdit }: { assignmentId: string; files: F[]; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [link, setLink] = useState({ kind: 'video' as 'video' | 'hibajegy', url: '', note: '' });
  if (!canEdit && !files.length) return null;
  const done = (ok: boolean, text: string) => { setBusy(false); setMsg(text); if (ok) router.refresh(); };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX) { setMsg('A kép legfeljebb 2 MB lehet.'); return; }
    setBusy(true);
    const data = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(file);
    }).catch(() => '');
    if (!data) { done(false, 'A fájl nem olvasható.'); return; }
    const r = await api<{ error?: string }>(`/api/qa/${assignmentId}/files`, 'POST', { kind: 'kep', name: file.name, data });
    done(r.ok, r.ok ? 'Kép feltöltve.' : r.data?.error ?? 'Nem sikerült.');
  };
  const addLink = async () => {
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/qa/${assignmentId}/files`, 'POST', link);
    if (r.ok) setLink({ ...link, url: '', note: '' });
    done(r.ok, r.ok ? 'Link mentve.' : r.data?.error ?? 'Nem sikerült.');
  };
  const remove = async (id: string) => {
    if (!confirm('Törlöd ezt a csatolmányt?')) return;
    setBusy(true);
    const r = await api<{ error?: string }>(`/api/qa/${assignmentId}/files?file=${id}`, 'DELETE');
    done(r.ok, r.ok ? 'Törölve.' : r.data?.error ?? 'Nem sikerült.');
  };
  const imgs = files.filter((f) => f.kind === 'kep'), links = files.filter((f) => f.kind !== 'kep');
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="qa-files">
      <div className="section-title">Képernyőképek és linkek</div>
      <div className="card stack" style={{ gap: 8 }}>
        {msg && <div className="tiny" role="status" data-testid="qa-files-msg">{msg}</div>}
        {imgs.length > 0 && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {imgs.map((f) => (
              <div key={f.id} className="stack" style={{ gap: 2, width: 140 }} data-testid="qa-file-img">
                <a href={`/api/qa/${assignmentId}/files/${f.id}`} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/qa/${assignmentId}/files/${f.id}`} alt={f.name} style={{ width: 140, height: 90, objectFit: 'cover', borderRadius: 6 }} />
                </a>
                <span className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{f.name} · {Math.max(1, Math.round(f.size / 1024))} KB</span>
                {canEdit && <button className="btn ghost small" disabled={busy} onClick={() => remove(f.id)} data-testid="qa-file-del">Törlés</button>}
              </div>
            ))}
          </div>
        )}
        {links.map((f) => (
          <div key={f.id} className="row small" style={{ gap: 6, flexWrap: 'wrap' }} data-testid="qa-file-link">
            <span className="badge">{KIND[f.kind]}</span>
            <a href={f.url} target="_blank" rel="noopener noreferrer nofollow" style={{ flex: 1, minWidth: 160, overflowWrap: 'anywhere' }}>{f.url}</a>
            {f.note && <span className="tiny muted">{f.note}</span>}
            {canEdit && <button className="btn ghost small" disabled={busy} onClick={() => remove(f.id)}>Törlés</button>}
          </div>
        ))}
        {canEdit && <>
          <label className="field"><span className="lbl">Képernyőkép (PNG / JPEG / WebP, legfeljebb 2 MB, legfeljebb 6 db)</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} data-testid="qa-file-input" /></label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <select value={link.kind} onChange={(e) => setLink({ ...link, kind: e.target.value as 'video' | 'hibajegy' })} data-testid="qa-link-kind">
              <option value="video">Videó</option><option value="hibajegy">Hibajegy</option></select>
            <input type="text" style={{ flex: 2, minWidth: 180 }} placeholder="https://…" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} data-testid="qa-link-url" />
            <input type="text" style={{ flex: 1, minWidth: 120 }} placeholder="megjegyzés (nem kötelező)" value={link.note} onChange={(e) => setLink({ ...link, note: e.target.value })} data-testid="qa-link-note" />
            <button className="btn small" disabled={busy || !link.url.trim()} onClick={addLink} data-testid="qa-link-save">Link hozzáadása</button>
          </div>
          <div className="tiny muted">A felvételt marketingben csak a jogok és a build / embargó ellenőrzése után használjuk. Csatolmányt csak addig adhatsz hozzá, amíg a feladat nyitott.</div>
        </>}
      </div>
    </div>
  );
}
