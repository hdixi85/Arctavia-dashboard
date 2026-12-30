'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { CHANNEL_LABEL, type Channel } from '@/lib/marketing-plan-shared';
import { MAX_VIDEO_BYTES, uploadType } from '@/lib/marketing-video-shared';

/** Több videó feltöltése egyszerre, telefonról is. A fájl a böngészőből közvetlenül a videótárba megy. */
type Up = { key: number; file: File; title: string; pct: number; state: 'var' | 'megy' | 'kesz' | 'hiba'; error: string };
const mb = (n: number) => `${Math.max(1, Math.round(n / 1e6))} MB`;
/** A fájlnévből olvasható név (kiterjesztés és aláhúzások nélkül). */
export const nameOf = (f: string) => { const s = f.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160); return s.length >= 2 ? s : 'Új videó'; };

function put(url: string, file: File, type: string, onPct: (n: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('Content-Type', type);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onPct(Math.floor((e.loaded / e.total) * 100)); };
    x.onload = () => resolve(x.status >= 200 && x.status < 300 ? null : `A videótár nem fogadta el a fájlt (${x.status}).`);
    x.onerror = () => resolve('Megszakadt a feltöltés, vagy a videótár nem engedi ezt az oldalt. Próbáld újra; ha marad, az admin nézze meg a videótár beállítását.');
    x.send(file);
  });
}

export function VideoUpload({ gameId, channels, prev, ideas, onDone }: { gameId: string; channels: Channel[]; prev?: { id: string; title: string; channel: Channel; caption: string } | null; ideas: { id: string; title: string }[]; onDone?: () => void }) {
  const router = useRouter();
  const [ups, setUps] = useState<Up[]>([]), [channel, setChannel] = useState<Channel | ''>(prev?.channel ?? channels[0] ?? ''), [caption, setCaption] = useState(prev?.caption ?? ''), [idea, setIdea] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ t: 'ok' | 'bad'; m: string } | null>(null);
  const n = useRef(0);
  const patch = (key: number, p: Partial<Up>) => setUps((l) => l.map((u) => (u.key === key ? { ...u, ...p } : u)));
  // feltöltés közben a bezárás elveszítené a fájlt: a böngésző rákérdez
  useEffect(() => { if (!busy) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [busy]);
  const pick = (list: FileList | null) => {
    setMsg(null);
    const files = [...(list ?? [])].slice(0, prev ? 1 : 20);
    setUps((l) => [...(prev ? [] : l.filter((u) => u.state !== 'kesz')), ...files.map((file) => ({ key: ++n.current, file, title: prev?.title ?? nameOf(file.name), pct: 0,
      ...(!uploadType(file.name, file.type) ? { state: 'hiba' as const, error: 'Csak MP4, MOV vagy WebM videó tölthető fel.' } : file.size > MAX_VIDEO_BYTES ? { state: 'hiba' as const, error: `Túl nagy (${mb(file.size)}). Legfeljebb ${MAX_VIDEO_BYTES / 1e6} MB lehet.` } : { state: 'var' as const, error: '' }) }))]);
  };
  const start = async () => {
    setBusy(true); setMsg(null);
    let ok = 0, bad = 0;
    for (const u of ups.filter((x) => x.state === 'var' || (x.state === 'hiba' && uploadType(x.file.name, x.file.type) && x.file.size <= MAX_VIDEO_BYTES))) {
      patch(u.key, { state: 'megy', pct: 0, error: '' });
      let error: string | null;
      try {
        const b = await api<{ id?: string; url?: string; contentType?: string; error?: string }>(`/api/marketing/games/${gameId}/upload`, 'POST', { name: u.file.name, size: u.file.size, type: u.file.type, title: u.title.trim(), channel, caption, prevId: prev?.id ?? null, ideaId: idea || null });
        error = !b.ok || !b.data.url ? b.data?.error ?? 'Nem sikerült elindítani a feltöltést.' : await put(b.data.url, u.file, b.data.contentType!, (pct) => patch(u.key, { pct }));
        if (!error) { const d = await api<{ error?: string }>(`/api/marketing/uploads/${b.data.id}`, 'POST', {}); if (!d.ok) error = d.data?.error ?? 'A feltöltött videót nem tudtam ellenőrizni.'; }
      } catch { error = 'Nincs kapcsolat. Próbáld újra.'; }
      if (error) { bad++; patch(u.key, { state: 'hiba', error }); } else { ok++; patch(u.key, { state: 'kesz', pct: 100 }); }
    }
    setBusy(false);
    setMsg(bad ? { t: 'bad', m: `${ok ? `${ok} videó feltöltve, ` : ''}${bad} nem sikerült. Az okát a videónál látod.` } : { t: 'ok', m: `${ok} videó feltöltve. A Claude a következő munkanapi futásában megnézi.` });
    if (ok) router.refresh();
    if (ok && !bad) onDone?.();
  };
  const ready = ups.some((u) => u.state === 'var' || u.state === 'hiba') && ups.every((u) => u.title.trim().length >= 2) && !!channel;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="vu">
      <div className="field"><label htmlFor="vu-f">{prev ? 'A javított videó' : 'Videók a gépedről vagy a telefonodról'}</label>
        <input id="vu-f" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" multiple={!prev} disabled={busy} onChange={(e) => { pick(e.target.files); e.target.value = ''; }} data-testid="vu-file" />
        <div className="tiny muted">MP4, MOV vagy WebM, videónként legfeljebb {MAX_VIDEO_BYTES / 1e6} MB. {prev ? '' : 'Egyszerre többet is választhatsz.'}</div></div>
      {ups.map((u) => (
        <div key={u.key} className="box stack" style={{ gap: 6 }} data-testid="vu-item" data-state={u.state}>
          <div className="field"><label htmlFor={`vu-t${u.key}`}>A videó neve</label><input id={`vu-t${u.key}`} type="text" value={u.title} disabled={u.state === 'megy' || u.state === 'kesz'} onChange={(e) => patch(u.key, { title: e.target.value })} data-testid="vu-title" /></div>
          <div className="row small"><span className="muted">{mb(u.file.size)}</span><span className="spacer" />{u.state === 'megy' ? <b>{u.pct < 100 ? `${u.pct}%` : 'Ellenőrzöm…'}</b> : u.state === 'kesz' ? <span className="badge b-ok">Feltöltve</span> : !busy && <button className="btn ghost small" onClick={() => setUps((l) => l.filter((x) => x.key !== u.key))}>Mégse</button>}</div>
          {u.state === 'megy' && <progress max={100} value={u.pct} style={{ width: '100%' }} aria-label={`Feltöltés: ${u.title}`} />}
          {u.state === 'hiba' && <div className="alert bad small" data-testid="vu-error">{u.error}</div>}
        </div>))}
      {ups.length > 0 && <>
        <div className="field"><label htmlFor="vu-c">Hova készült?</label><select id="vu-c" value={channel} disabled={busy} onChange={(e) => setChannel(e.target.value as Channel)} data-testid="vu-channel">{channels.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}</select></div>
        <div className="field"><label htmlFor="vu-k">Tervezett cím és szöveg (nem kötelező)</label><textarea id="vu-k" rows={2} style={{ minHeight: 60 }} value={caption} disabled={busy} onChange={(e) => setCaption(e.target.value)} /></div>
        {!prev && ideas.length > 0 && ups.length === 1 && <div className="field"><label htmlFor="vu-i">Melyik ötletből készült?</label><select id="vu-i" value={idea} disabled={busy} onChange={(e) => setIdea(e.target.value)}><option value="">– egyikből sem –</option>{ideas.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</select></div>}
        {busy && <div className="tiny muted">Hagyd nyitva ezt az oldalt, amíg a feltöltés tart.</div>}</>}
      {msg && <div className={`alert ${msg.t} small`} role="status" data-testid="vu-msg">{msg.m}</div>}
      {ups.some((u) => u.state !== 'kesz') && <div><button className="btn primary small" disabled={busy || !ready} onClick={start} data-testid="vu-start">{busy ? 'Feltöltés…' : 'Feltöltöm és átnézetem'}</button></div>}
    </div>
  );
}
