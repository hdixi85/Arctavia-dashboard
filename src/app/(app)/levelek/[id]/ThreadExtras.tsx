'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import type { Card, StoreCheck, ThreadSummary } from '@/lib/inbox';
import type { MeetingDefaults } from '@/lib/meetings';
import { fmtDateTime } from '@/lib/time';
import { reviewStrength } from '@/lib/review-strength';

const VERDICT: Record<string, [string, string]> = { erdemes: ['Érdemes megnézni', 'b-ok'], nem: ['Nem nekünk való', 'b-bad'], bizonytalan: ['Bizonytalan', 'b-info'] };
const n = (x: number) => x.toLocaleString('hu-HU');
type Meeting = { id: string; title: string; start_at: string; time_zone: string; attendees: string[]; html_link: string | null; meet_link: string | null; brief: ThreadSummary | null };

/** Összefoglaló a szálhoz (lényeg, nyitott kérdések, mit jó lenne megtudni). */
export function SummaryCard({ c, messageCount }: { c: Card; messageCount: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = c.summary;
  const stale = s && s.messageId !== c.last_message_id;
  const refresh = async () => {
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/threads/${c.id}/summary`, 'POST', {});
    setBusy(false);
    if (!r.ok) setErr(r.data?.error ?? 'Nem sikerült.'); else router.refresh();
  };
  if (!s && messageCount < 3) return null;
  return (
    <section className="card stack" style={{ gap: 6 }} data-testid="thread-summary">
      <div className="row"><b className="small">Összefoglaló</b><span className="spacer" />
        <button className="tbtn sub" style={{ minHeight: 32 }} disabled={busy} onClick={refresh}>{busy ? 'Készül…' : s ? 'Frissítés' : 'Elkészítés'}</button></div>
      {err && <div className="alert bad small">{err}</div>}
      {!s && <div className="small muted">Hosszabb levelezésnél pár percen belül magától elkészül.</div>}
      {s && <>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{s.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
        {s.open.length > 0 && <div className="small"><b>Nyitott kérdés:</b><ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{s.open.map((p, i) => <li key={i}>{p}</li>)}</ul></div>}
        {s.learn.length > 0 && <div className="small"><b>Jó lenne megtudni:</b><ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{s.learn.map((p, i) => <li key={i}>{p}</li>)}</ul></div>}
        <div className="tiny muted">AI-összefoglaló · {fmtDateTime(s.at)}{stale ? ' · azóta új levél jött, frissül' : ''}</div>
      </>}
    </section>
  );
}

/** Store-linkek: adatok közvetlenül a boltból + AI-javaslat; visszajelzésből tanul. */
export function StoreCard({ c }: { c: Card }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const s: StoreCheck | null = c.store_check;
  if (!s) return null;
  const [label, cls] = VERDICT[s.verdict] ?? VERDICT.bizonytalan;
  const fb = async (interested: boolean) => { setBusy(true); await api(`/api/threads/${c.id}/store`, 'POST', { action: 'feedback', interested }); setBusy(false); router.refresh(); };
  return (
    <section className="card stack" style={{ gap: 6 }} data-testid="store-check">
      <div className="row"><b className="small">Store-link</b><span className={`badge ${cls}`}>{label}</span></div>
      <div className="small">{s.reason}</div>
      {s.items.map((i) => (
        <div key={i.url} className="small">
          <a className="lnk" href={i.url} target="_blank" rel="noreferrer noopener">{i.steam?.name ?? i.store}</a>
          {i.steam && <span className="muted"> · {i.steam.price ?? 'ár: –'} · {i.steam.comingSoon ? 'még nem jelent meg' : i.steam.releaseDate ?? '–'}
            {i.steam.reviews && i.steam.reviews.total > 0 ? ` · ${i.steam.reviews.pct}% pozitív (${n(i.steam.reviews.total)} értékelés – ${reviewStrength(i.steam.reviews.total).label})` : ' · még nincs értékelés'}
            {i.charts?.last30?.avg != null ? ` · 30 napos átlag: ${n(i.charts.last30.avg)} játékos` : ''}</span>}
          {i.quest && <span className="muted"> · Quest: {i.quest.rating ?? '–'} ★ ({i.quest.ratingCount != null ? `${n(i.quest.ratingCount)} értékelés – ${reviewStrength(i.quest.ratingCount).label}` : '– értékelés'}, vrdb.app)</span>}
          {!i.steam && !i.quest && <span className="muted"> · adat nem lekérhető ebből a boltból</span>}
        </div>
      ))}
      {s.similar.length > 0 && <div className="tiny muted">Hasonló korábbi döntések: {s.similar.map((x) => `${x.name} (${x.outcome})`).join(', ')}</div>}
      {s.feedback ? <div className="tiny muted">Visszajelzés rögzítve: {s.feedback.up ? 'érdekel minket' : 'nem nekünk való'} – a következő ajánlásoknál figyelembe veszi.</div> : (
        <div className="row" style={{ gap: 8 }}>
          <button className="tbtn sub" disabled={busy} onClick={() => fb(true)} data-testid="store-yes">Érdekel minket</button>
          <button className="tbtn sub" disabled={busy} onClick={() => fb(false)} data-testid="store-no">Nem nekünk való</button>
        </div>
      )}
      <div className="tiny muted">AI-javaslat a store-adatok és a korábbi döntéseitek alapján · {fmtDateTime(s.at)}</div>
    </section>
  );
}

/** Meetingek a szálban + „Meeting” űrlap (Google Naptár + Meet, meghívó Márknak és a partnernek). */
export function MeetingPanel({ c, meetings, open, setOpen }: { c: Card; meetings: Meeting[]; open: boolean; setOpen: (b: boolean) => void }) {
  const router = useRouter();
  const [d, setD] = useState<MeetingDefaults | null>(null);
  const [f, setF] = useState({ title: '', date: '', time: '', timeZone: 'Europe/Budapest', durationMin: 30, attendees: [] as string[], extra: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  useEffect(() => {
    if (!open) return;
    setErr(''); setD(null); setKey(crypto.randomUUID());
    api<MeetingDefaults & { error?: string }>(`/api/threads/${c.id}/meeting`, 'GET').then((r) => {
      if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült betölteni.'); return; }
      setD(r.data);
      setF({ title: r.data.title, date: r.data.date ?? '', time: r.data.time ?? '', timeZone: r.data.timeZone, durationMin: r.data.durationMin, attendees: [...r.data.team, ...r.data.partners], extra: '' });
    });
  }, [open, c.id]);
  const all = d ? [...new Set([...d.team, ...d.partners])] : [];
  const create = async () => {
    const attendees = [...f.attendees, ...f.extra.split(/[,\s;]+/).filter(Boolean)];
    if (!confirm(`Létrehozod a meetinget, és kiküldöd a meghívót ide: ${attendees.join(', ')}?`)) return;
    setBusy(true); setErr('');
    const r = await api<{ error?: string; meeting?: { demo: boolean } }>(`/api/threads/${c.id}/meeting`, 'POST', { title: f.title, date: f.date, time: f.time, timeZone: f.timeZone, durationMin: Number(f.durationMin), attendees, requestKey: key });
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült.'); return; }
    setOpen(false); router.refresh();
  };
  return (
    <section id="meeting" className="stack" style={{ gap: 6 }}>
      {meetings.map((m) => (
        <div key={m.id} className="card small" data-testid="meeting">
          <b>📅 {m.title}</b>
          <div>{new Intl.DateTimeFormat('hu-HU', { timeZone: 'Europe/Budapest', month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(m.start_at))} (budapesti idő)</div>
          <div className="row" style={{ gap: 12 }}>{m.meet_link && <a className="lnk" href={m.meet_link} target="_blank" rel="noreferrer noopener">Google Meet</a>}{m.html_link && <a className="lnk" href={m.html_link} target="_blank" rel="noreferrer noopener">Naptárban</a>}</div>
          <div className="tiny muted">Meghívva: {m.attendees.join(', ')}</div>
          {m.brief && <details className="tiny" style={{ marginTop: 4 }}><summary>Felkészítő (csak belső)</summary>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{m.brief.points.map((p, i) => <li key={i}>{p}</li>)}{m.brief.open.map((p, i) => <li key={'o' + i}><b>Nyitott:</b> {p}</li>)}{m.brief.learn.map((p, i) => <li key={'l' + i}><b>Megtudni:</b> {p}</li>)}</ul></details>}
        </div>
      ))}
      {open && (
        <div className="sheet-bg" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Meeting" onClick={(e) => e.stopPropagation()} data-testid="meeting-sheet">
            <h2 style={{ margin: 0 }}>Meeting</h2>
            {!d && !err && <div className="small muted">Időpont keresése a levelezésben…</div>}
            {err && <div className="alert bad small">{err}</div>}
            {d && <>
              {d.quote ? <div className="alert info small">A levelezésben: „{d.quote}”{d.agreed ? ' (mindkét fél elfogadta)' : ' (javasolt időpont)'}</div>
                : <div className="small muted">A levelezésben nincs konkrét időpont – add meg kézzel.</div>}
              <div className="field"><label htmlFor="mt">Cím</label><input id="mt" type="text" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
              <div className="grid2">
                <div className="field"><label htmlFor="md">Nap</label><input id="md" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} data-testid="meeting-date" /></div>
                <div className="field"><label htmlFor="mh">Időpont</label><input id="mh" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} data-testid="meeting-time" /></div>
              </div>
              <div className="grid2">
                <div className="field"><label htmlFor="ml">Hossz</label>
                  <select id="ml" value={f.durationMin} onChange={(e) => setF({ ...f, durationMin: Number(e.target.value) })}>{[15, 30, 45, 60, 90].map((x) => <option key={x} value={x}>{x} perc</option>)}</select></div>
                <div className="field"><label htmlFor="mz">Időzóna</label>
                  <select id="mz" value={f.timeZone} onChange={(e) => setF({ ...f, timeZone: e.target.value })}>
                    {[...new Set([f.timeZone, 'Europe/Budapest', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo'])].map((z) => <option key={z} value={z}>{z}</option>)}</select></div>
              </div>
              <div className="field"><label>Meghívottak</label>
                {all.map((a) => (
                  <label key={a} className="row small" style={{ gap: 8 }}><input type="checkbox" style={{ width: 20, height: 20 }} checked={f.attendees.includes(a)}
                    onChange={(e) => setF({ ...f, attendees: e.target.checked ? [...f.attendees, a] : f.attendees.filter((x) => x !== a) })} />{a}{d.team.includes(a) ? ' (csapat)' : ''}</label>
                ))}
                <input type="text" placeholder="További e-mail címek (vesszővel)" aria-label="További meghívottak" value={f.extra} onChange={(e) => setF({ ...f, extra: e.target.value })} />
              </div>
              <div className="tiny muted">Az info@ naptárában jön létre Google Meet-linkkel; a meghívót a Google küldi ki. A meghívó szövege semleges – a belső összefoglaló csak nektek megy értesítésben.</div>
              <div className="row"><button className="tbtn sub" onClick={() => setOpen(false)}>Mégse</button><span className="spacer" />
                <button className="tbtn" disabled={busy || !f.date || !f.time} onClick={create} data-testid="meeting-create">{busy ? 'Létrehozás…' : 'Létrehozás és meghívó küldése'}</button></div>
            </>}
          </div>
        </div>
      )}
    </section>
  );
}
