'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { Brief, CalendarItem, campaignDetail } from '@/lib/marketing';

type D = NonNullable<Awaited<ReturnType<typeof campaignDetail>>>;
const CH: Record<string, string> = { discord: 'Discord', reddit: 'Reddit', tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', email: 'E-mail', egyeb: 'Értékelés' };
const ACC: Record<string, string> = { nincs_osszekotve: 'Nincs összekötve → kézi export', osszekotve: 'Összekötve', korlatozott: 'Korlátozott (pl. csak privát)' };
const BRIEF: [keyof Brief, string][] = [['usp', 'USP'], ['audience', 'Célközönség'], ['cta', 'CTA'], ['storeLink', 'Store-link'], ['timezone', 'Időzóna'], ['deadline', 'Határidő'], ['embargo', 'Embargo'],
  ['materials', 'Megengedett anyagok'], ['approver', 'Jóváhagyó'], ['kpi', 'KPI'], ['language', 'Nyelv (pl. en)']];

/** A tartalom szövegként (előnézet és export). */
function asText(channel: string, c: Record<string, unknown>): string {
  const g = (k: string) => String(c[k] ?? '');
  if (channel === 'discord') return `${g('title')}\n\n${g('body')}\n\n${g('feedbackQuestion')}`;
  if (channel === 'reddit') return ((c.posts as { subreddit: string; title: string; body: string }[]) ?? []).map((p) => `[${p.subreddit}]\n${p.title}\n\n${p.body}`).join('\n\n———\n\n');
  if (channel === 'tiktok') return `Hook A: ${g('hookA')}\nHook B: ${g('hookB')}\nKépernyőszöveg: ${g('onScreenText')}\nCaption: ${g('caption')}\nCTA: ${g('cta')}`;
  if (channel === 'youtube') return `SHORTS\n${g('shortTitle')}\n${g('shortDescription')}\n\nELŐZETES\n${g('trailerTitle')}\n${g('trailerDescription')}`;
  if (channel === 'instagram') return `REELS\n${g('reelCaption')}\n\nCAROUSEL\n${((c.carousel as string[]) ?? []).map((x, i) => `${i + 1}. ${x}`).join('\n')}`;
  return JSON.stringify(c, null, 2);
}

export function CampaignView({ d }: { d: D }) {
  const router = useRouter();
  const c = d.campaign;
  const [brief, setBrief] = useState<Brief>(c.brief);
  const [cal, setCal] = useState<CalendarItem[]>(c.calendar);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState<Record<string, string>>({});
  const call = async (url: string, method: 'POST' | 'PUT', b: unknown, ok: string) => { setBusy(true); const r = await api<{ error?: string }>(url, method, b); setBusy(false); setMsg(r.ok ? ok : r.data?.error ?? 'Nem sikerült.'); router.refresh(); return r.ok; };
  const acc = (ch: string) => d.accounts.find((a) => a.channel === ch);
  return (
    <div className="stack" data-testid="campaign">
      {msg && <div className="card small" role="status" data-testid="campaign-msg">{msg}</div>}
      <div className="card stack" style={{ gap: 4 }}><b>{c.name}</b><div className="tiny muted">Állapot: {c.status} · A kampány indítása nem külső közzététel.</div>
        <div className="row" style={{ gap: 6 }}>{c.status === 'tervezet' && <button className="btn small" disabled={busy} onClick={() => call(`/api/campaigns/${c.id}`, 'PUT', { status: 'pilot' }, 'Pilot elindítva (belső állapot – semmi nem ment ki).')}>Pilot indítása</button>}
          {c.status === 'pilot' && <button className="btn ghost small" disabled={busy} onClick={() => call(`/api/campaigns/${c.id}`, 'PUT', { status: 'lezart' }, 'Lezárva.')}>Lezárás</button>}</div></div>

      <details className="card" data-testid="campaign-brief"><summary>Kampánybrief</summary>
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          {BRIEF.map(([k, l]) => <div key={k} className="field"><label htmlFor={`b-${k}`}>{l}</label><input id={`b-${k}`} type="text" value={brief[k] ?? ''} onChange={(e) => setBrief({ ...brief, [k]: e.target.value })} /></div>)}
          <button className="btn" disabled={busy} onClick={() => call(`/api/campaigns/${c.id}`, 'PUT', { brief }, 'Brief mentve.')}>Brief mentése</button>
        </div></details>

      <div className="sec">Kéthetes pilot – naptár és felelősök</div>
      <div className="card stack" style={{ gap: 6 }} data-testid="campaign-calendar">
        {cal.map((it, i) => (
          <div key={i} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <input type="checkbox" checked={it.done} aria-label="Kész" onChange={(e) => setCal(cal.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} />
            <span className="tiny" style={{ minWidth: 54 }}>{it.day}. nap</span><span className="badge">{CH[it.channel] ?? it.channel}</span>
            <span className="small" style={{ flex: 1, minWidth: 140 }}>{it.task}</span>
            <input type="text" value={it.owner} placeholder="Felelős" aria-label="Felelős" style={{ width: 110 }} onChange={(e) => setCal(cal.map((x, j) => (j === i ? { ...x, owner: e.target.value } : x)))} />
          </div>
        ))}
        <button className="btn ghost small" disabled={busy} onClick={() => call(`/api/campaigns/${c.id}`, 'PUT', { calendar: cal }, 'Naptár mentve.')} data-testid="calendar-save">Naptár mentése</button>
      </div>

      <div className="sec">Tartalom csatornánként</div>
      <button className="btn" disabled={busy} onClick={() => call(`/api/campaigns/${c.id}/generate`, 'POST', {}, 'Tervezetek elkészültek (a jóváhagyottakat nem írta felül).')} data-testid="campaign-generate">
        {d.contents.length ? 'Tervezetek újragenerálása' : 'Tartalomtervezetek készítése (5 csatorna)'}</button>
      {d.contents.map((x) => {
        const text = asText(x.channel, x.content);
        const editing = edit[x.id] !== undefined;
        return (
          <section key={x.id} className="card stack" style={{ gap: 6 }} data-testid="campaign-content">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b style={{ flex: 1 }}>{CH[x.channel]}</b><span className={`badge ${x.status === 'jovahagyva' ? 'b-ok' : 'b-info'}`}>{x.status === 'jovahagyva' ? `Jóváhagyva (v${x.approved_version})` : `Tervezet v${x.version}`}</span></div>
            <div className="tiny muted">Fiók ({c.brand === 'xreal' ? 'XREAL' : 'Arctavia'}): {ACC[acc(x.channel)?.status ?? 'nincs_osszekotve']}. {acc(x.channel)?.note}</div>
            {x.channel === 'reddit' && <div className="alert warn small">Közzététel előtt subredditenként ellenőrizd a szabályokat, a flair-t és az önpromó-szabályt; nincs tömeges vagy másolt poszt, nincs szavazáskérés.</div>}
            {editing ? <textarea rows={10} value={edit[x.id]} onChange={(e) => setEdit({ ...edit, [x.id]: e.target.value })} aria-label="Tartalom (JSON)" />
              : <pre className="digest-pre" data-testid="content-preview">{text}</pre>}
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {!editing && <button className="btn ghost small" onClick={() => setEdit({ ...edit, [x.id]: JSON.stringify(x.content, null, 2) })}>Szerkesztés</button>}
              {editing && <button className="btn small" disabled={busy} onClick={async () => { let parsed: unknown; try { parsed = JSON.parse(edit[x.id]); } catch { setMsg('A szerkesztett tartalom nem érvényes JSON.'); return; }
                if (await call(`/api/campaigns/content/${x.id}`, 'PUT', { expectedVersion: x.version, content: parsed }, 'Mentve új verzióként – a jóváhagyás elvész.')) { const n = { ...edit }; delete n[x.id]; setEdit(n); } }}>Mentés</button>}
              {!editing && x.status !== 'jovahagyva' && <button className="btn small" disabled={busy} onClick={() => call(`/api/campaigns/content/${x.id}/approve`, 'POST', { version: x.version }, 'Jóváhagyva.')} data-testid="content-approve">Jóváhagyás (v{x.version})</button>}
              <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(text)}>Másolás</button>
              <a className="btn ghost small" download={`${c.name}-${x.channel}.txt`} href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>Export (.txt)</a>
            </div>
          </section>
        );
      })}

      {d.outreach.length > 0 && <><div className="sec">Creator-megkeresések ehhez a játékhoz</div>
        <div className="card small">{d.outreach.map((o) => <div key={o.id}>{o.creator_name} · {o.status} · v{o.version}</div>)}</div></>}
    </div>
  );
}
