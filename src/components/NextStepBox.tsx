'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from './api';
import type { NextStep } from '@/lib/next-step';

const STEPS = ['Teszt', 'Átnézés', 'Döntés', 'Asztal'];
/** A pontozás dobozát kinyitja, és a döntéshez görget. */
function toDecision() {
  const box = document.querySelector<HTMLDetailsElement>('[data-testid=publisher-score]');
  for (let d = box?.closest('details') ?? null; d; d = d.parentElement?.closest('details') ?? null) d.open = true;   // a levél oldalán a pontszám egy összecsukott részben van
  document.getElementById('dontes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
export function NextStepBox({ s, threadId, inline = false }: { s: NextStep; threadId: string; inline?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const desk = async () => {
    setBusy(true); setMsg('');
    const r = await api<{ error?: string }>(`/api/threads/${threadId}/lead-choice`, 'POST', { choice: 'tovabb', desk: true });
    setBusy(false);
    if (r.ok) router.refresh(); else setMsg(r.data?.error ?? 'Nem sikerült.');
  };
  const id = inline ? 'next-step-inline' : 'next-step', go = inline ? 'next-go-inline' : 'next-go';
  const quiet = ['fut', 'szunet', 'asztalon', 'kritikus'].includes(s.key);
  const cls = `btn small ${quiet ? '' : 'primary'}`;
  return (
    <div className={`card stack nextstep ${inline ? 'inline' : ''}`} style={{ gap: 8 }} data-testid={id} data-step={s.key}>
      {!inline && s.key !== 'kesz' && <ol className="steps" aria-label="Hol tart a játék">
        {STEPS.map((x, i) => <li key={x} className={i + 1 < s.at || s.key === 'asztalon' ? 'done' : i + 1 === s.at ? 'on' : ''} aria-current={i + 1 === s.at ? 'step' : undefined}>{x}</li>)}
      </ol>}
      <div className="small"><b>Következő lépés:</b> {s.text}</div>
      {s.button && <div>
        {s.key === 'asztal' ? <button type="button" className={cls} disabled={busy} onClick={desk} data-testid={go}>{s.button}</button>
          : s.key === 'dontes' ? <button type="button" className={cls} onClick={toDecision} data-testid={go}>{s.button}</button>
          : s.href!.startsWith('#') ? <a className={cls} href={s.href} data-testid={go}>{s.button}</a>
          : <Link className={cls} href={s.href!} data-testid={go}>{s.button} ›</Link>}
      </div>}
      {msg && <div className="tiny b-bad" role="status" data-testid="next-msg">{msg}</div>}
    </div>
  );
}
