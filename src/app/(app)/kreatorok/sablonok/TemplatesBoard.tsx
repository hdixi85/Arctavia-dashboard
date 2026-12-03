'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { api } from '@/components/api';
import type { OutreachTemplate } from '@/lib/outreach';
import { renderTemplate, TEMPLATE_FIELDS, type TemplateField } from '@/lib/outreach-template';

const GOAL: Record<string, string> = { '': 'Bármely cél', bemutatkozas: 'Bemutatkozás', tesztkulcs: 'Tesztkulcs', preview: 'Preview', launch: 'Launch coverage', fizetett: 'Fizetett együttműködés' };
/** Előnézeti mintaadat – csak a szerkesztőben látszik, levélbe sosem kerül. */
const SAMPLE: Record<TemplateField, string> = { nev: 'Alex', csatorna: '@alexvr', peldavideo: 'Top 5 Quest shooters', peldavideo_link: 'https://youtube.com/watch?v=…', jatek: 'Lantern Drift',
  store_link: 'https://store.steampowered.com/app/…', alairas: 'Best regards,\nThe Arctavia Team' };
const EMPTY = { id: '', name: '', goal: '', language: 'en', subject: '', body: '' };

export function TemplatesBoard({ items }: { items: OutreachTemplate[] }) {
  const router = useRouter();
  const [t, setT] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const insert = (k: string) => {
    const el = bodyRef.current, tag = `{${k}}`;
    if (!el) return setT({ ...t, body: t.body + tag });
    const s = el.selectionStart ?? t.body.length, e = el.selectionEnd ?? s;
    setT({ ...t, body: t.body.slice(0, s) + tag + t.body.slice(e) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + tag.length, s + tag.length); });
  };
  const prevBody = renderTemplate(t.body, SAMPLE), prevSubj = renderTemplate(t.subject, SAMPLE);
  const save = async () => {
    setBusy(true);
    const payload = { name: t.name, goal: t.goal || null, language: t.language, subject: t.subject, body: t.body };
    const r = await api<{ error?: string }>(t.id ? `/api/templates/${t.id}` : '/api/templates', t.id ? 'PUT' : 'POST', payload);
    setBusy(false); setMsg(r.ok ? 'Sablon mentve.' : r.data?.error ?? 'Nem sikerült.');
    if (r.ok) { setT(EMPTY); router.refresh(); }
  };
  return (
    <div className="stack" data-testid="templates">
      {msg && <div className="card small" role="status" data-testid="tpl-msg">{msg}</div>}
      <div className="sec">Sablonok ({items.length})</div>
      {items.length === 0 && <p className="empty">Még nincs sablon. Lent írhatsz egyet.</p>}
      {items.map((x) => (
        <div key={x.id} className="card small row" style={{ gap: 8, flexWrap: 'wrap' }} data-testid="tpl-card">
          <span style={{ flex: 1, minWidth: 0 }}><b>{x.name}</b> <span className="tiny muted">{GOAL[x.goal ?? '']} · {x.language}</span><div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{x.subject}</div></span>
          <button className="btn ghost small" onClick={() => setT({ id: x.id, name: x.name, goal: x.goal ?? '', language: x.language, subject: x.subject, body: x.body })} data-testid="tpl-edit">Szerkesztés</button>
          <button className="btn ghost small" disabled={busy} onClick={async () => { if (!confirm(`Törlöd a(z) „${x.name}” sablont? A már elkészült megkeresések nem változnak.`)) return; await api(`/api/templates/${x.id}`, 'DELETE'); router.refresh(); }}>Törlés</button>
        </div>
      ))}

      <div className="sec">{t.id ? 'Sablon szerkesztése' : 'Új sablon'}</div>
      <form className="card stack" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input type="text" value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} placeholder="Sablon neve (pl. Quest bemutatkozás – angol)" aria-label="Sablon neve" required data-testid="tpl-name" />
        <div className="grid2">
          <select value={t.goal} onChange={(e) => setT({ ...t, goal: e.target.value })} aria-label="Cél">{Object.entries(GOAL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="text" value={t.language} onChange={(e) => setT({ ...t, language: e.target.value })} placeholder="Nyelv (en, hu…)" aria-label="Nyelv" maxLength={10} />
        </div>
        <input type="text" value={t.subject} onChange={(e) => setT({ ...t, subject: e.target.value })} placeholder="Tárgy, pl. {jatek} – for {nev}" aria-label="Tárgy" data-testid="tpl-subject" />
        <div className="chips2" aria-label="Mező beszúrása">
          {(Object.keys(TEMPLATE_FIELDS) as TemplateField[]).map((k) => <button type="button" key={k} className="chip2" onClick={() => insert(k)} data-testid={`tpl-field-${k}`}>+ {TEMPLATE_FIELDS[k]}</button>)}
        </div>
        <textarea ref={bodyRef} value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} rows={10} aria-label="Sablon szövege" required data-testid="tpl-body"
          placeholder={'Hi {nev},\n\nI really liked your video "{peldavideo}". …\n\n{alairas}'} />
        {(prevBody.unknown.length > 0 || prevSubj.unknown.length > 0) && <div className="tiny b-warn">Ismeretlen mező: {[...prevSubj.unknown, ...prevBody.unknown].join(', ')} – ezt a rendszer nem tölti ki.</div>}
        {t.body && <details className="small" open><summary>Előnézet mintaadattal</summary>
          <div className="card small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} data-testid="tpl-preview"><b>{prevSubj.text}</b>{'\n\n'}{prevBody.text}</div></details>}
        <div className="row" style={{ gap: 6 }}>
          <button className="btn" disabled={busy} data-testid="tpl-save">{t.id ? 'Mentés' : 'Sablon mentése'}</button>
          {t.id && <button type="button" className="btn ghost" onClick={() => setT(EMPTY)}>Mégse</button>}
        </div>
        <div className="tiny muted">A mezőket a rendszer creatoronként az adatokból tölti ki. Ha valamelyikhez nincs adat (pl. nincs mért példavideó), a helyén „[[HIÁNYZIK: …]]” jelenik meg – ezt pótolni kell, addig a megkeresés nem hagyható jóvá. Az aláírás mindig a választott márkáé.</div>
      </form>
    </div>
  );
}
