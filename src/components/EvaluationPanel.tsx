'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from './api';
import type { Evaluation, Featured } from '@/lib/evaluation';

const LABEL: Record<string, string> = {
  jatekelmeny: 'Játékélmény, egyediség', piac: 'Piaci kereslet, konkurencia', keszultseg: 'Fejlesztési készültség', csapat: 'Csapat, megvalósíthatóság',
  finanszirozas: 'Finanszírozási igény (csak tájékoztató)', bevetel: 'Bevételi potenciál', marketing: 'Marketing, ügyfélszerzés', jatekosadatok: 'Játékosadatok',
  adaptacio: 'Platform-adaptáció', illeszkedes: 'Illeszkedés (Arctavia / XREAL)', kockazat: 'Kockázat és megtérülés',
};
const KIND: Record<string, [string, string]> = { teny: ['TÉNY', 'k-teny'], allitas: ['ÁLLÍTÁS', 'k-allitas'], becsles: ['BECSLÉS', 'k-becsles'], nincs_adat: ['NINCS ADAT', 'k-nincs'] };
const CERT: Record<string, string> = { magas: 'magas bizonyosság', kozepes: 'közepes bizonyosság', alacsony: 'alacsony bizonyosság' };

export function KindTag({ k }: { k: string }) { const [t, c] = KIND[k] ?? KIND.becsles; return <span className={`ktag ${c}`}>{t}</span>; }
export function ScoreBadge({ e }: { e: Pick<Evaluation, 'score' | 'certainty'> }) {
  if (e.score == null) return <span className="sbadge" data-testid="score-badge">– /100</span>;
  const cls = e.score >= 70 ? 'hi' : e.score >= 50 ? 'mid' : 'lo';
  return <span className={`sbadge ${cls}`} data-testid="score-badge" title={CERT[e.certainty]}>{e.score}<small>/100</small></span>;
}

/** A linkek közül a döntéshez legfontosabbak: Steam, Quest, demó/build, trailer/videó, pitch deck. */
export function keyLinks(e: Pick<Evaluation, 'links'>) {
  const pick = (re: RegExp, label: string) => { const l = (e.links ?? []).find((x) => re.test(x.label)); return l ? { label, url: l.url } : null; };
  return [pick(/^Steam$/, 'Steam'), pick(/^Quest store$/, 'Quest'), pick(/^(Build|itch\.io)$/, 'Demó'), pick(/^Videó$/, 'Trailer'), pick(/^(Deck|Google Drive|Dropbox)$/, 'Pitch deck')].filter(Boolean) as { label: string; url: string }[];
}

/** Részletes értékelés: összegzés, tények, mutatók forrásjelöléssel, 11 szempont, lehetőség/kockázat, következő lépés. */
export function EvaluationPanel({ e, threadId, compact = false }: { e: Evaluation; threadId?: string; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const redo = async () => { if (!threadId) return; setBusy(true); await api(`/api/threads/${threadId}/evaluate`, 'POST', {}); setBusy(false); router.refresh(); };
  return (
    <div className="stack evalp" style={{ gap: 8 }} data-testid="evaluation">
      <div className="row" style={{ gap: 8 }}><ScoreBadge e={e} /><span className="tiny muted">{CERT[e.certainty]}</span><span className="spacer" />
        {threadId && !compact && <button className="tbtn sub" style={{ minHeight: 30, fontSize: 12 }} disabled={busy} onClick={redo}>{busy ? 'Készül…' : 'Újraértékelés'}</button>}</div>
      {e.summary && <div className="small"><b>{e.summary}</b></div>}
      {e.description && <div className="small">{e.description}</div>}
      {(e.decks ?? []).length > 0 && <div className="tiny muted" data-testid="eval-decks">📎 Figyelembe vett pitch deck: {e.decks!.map((d) => `${d.name}${d.pages ? ` (${d.pages} oldal)` : ''}`).join(', ')}</div>}
      <div className="chips2">
        {e.platforms.length > 0 && <span className="chip2">{e.platforms.join(', ')}</span>}
        {e.genre && <span className="chip2">{e.genre}</span>}
        <span className="chip2">Státusz: {e.devStatus || 'nincs adat'}</span>
        <span className="chip2">Funding: {e.fundingNeed || 'nincs adat'}</span>
        {e.releaseDate && <span className="chip2">Megjelenés: {e.releaseDate}</span>}
        {e.pricing && <span className="chip2">Ár: {e.pricing}</span>}
      </div>
      {e.metrics.length > 0 && (
        <div className="small"><b>Mutatók</b>
          <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>{e.metrics.map((m, i) => <li key={i}>{m.label}: <b>{m.value}</b> <KindTag k={m.kind} /></li>)}</ul></div>
      )}
      <div className="small"><b>Lehetőség:</b> {e.opportunity || 'nincs adat'}<br /><b>Kockázat:</b> {e.risk || 'nincs adat'}<br /><b>Következő lépés:</b> {e.nextStep || '—'}</div>
      {!compact && (
        <details className="small"><summary className="muted">Szempontok (11)</summary>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            {e.criteria.map((c) => (
              <div key={c.key} data-testid="criterion">
                <div className="row" style={{ gap: 6 }}><span style={{ flex: 1 }}>{LABEL[c.key] ?? c.key}</span><KindTag k={c.basis} /><b style={{ minWidth: 34, textAlign: 'right' }}>{c.score == null ? '–' : `${c.score}/10`}</b></div>
                <div className="sbar"><i style={{ width: `${(c.score ?? 0) * 10}%` }} /></div>
                <div className="tiny muted">{c.note}</div>
              </div>
            ))}
            <div className="tiny muted">A pontszám a szempontok súlyozott átlaga (a finanszírozás nem számít bele). TÉNY = boltból ellenőrzött adat, ÁLLÍTÁS = a fejlesztő írta (levél vagy pitch deck), BECSLÉS = AI-vélemény.</div>
          </div>
        </details>
      )}
      {keyLinks(e).length > 0 && <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{keyLinks(e).map((l) => <a key={l.label} className="lnk small" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</div>}
    </div>
  );
}

/** A Steam teljes méretű képernyőképe helyett a 600×338-as változat (a régebben mentett értékeléseknél is). */
export function smallImage(url: string): string {
  return /steamstatic\.com\/.*\.1920x1080\.jpg/.test(url) ? url.replace('.1920x1080.jpg', '.600x338.jpg') : url;
}

/** Kiemelt játékkártyák (top 3) a „Ma” képernyőn: kép, pontszám, lényeg, linkek, következő lépés. */
export function FeaturedCards({ items }: { items: Featured[] }) {
  if (!items.length) return null;
  return (
    <div className="feat" data-testid="featured">
      {items.map((f) => (
        <article key={f.thread_id} className="fcard" data-testid="featured-card">
          <div className="fimg" style={f.images.screenshot || f.images.header ? { backgroundImage: `url("${smallImage((f.images.screenshot || f.images.header)!).replace(/"/g, '')}")` } : undefined}>
            {!(f.images.screenshot || f.images.header) && <span className="tiny">nincs kép (nincs bolti oldal)</span>}
            <span className="fscore"><ScoreBadge e={f} /></span>
            <span className="fcert tiny">{CERT[f.certainty]}</span>
          </div>
          <div className="stack" style={{ gap: 6, padding: '10px 12px' }}>
            <Link href={f.project_id ? `/${f.project_kind === 'futo' ? 'projektek' : 'asztalon'}/${f.project_id}` : `/levelek/${f.thread_id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
              <b style={{ fontSize: 16 }}>{f.gameName || 'Névtelen játék'}</b></Link>
            <div className="tiny muted">{[f.platforms.join(', '), f.genre].filter(Boolean).join(' · ') || 'platform: nincs adat'}</div>
            <div className="small clamp3">{f.description}</div>
            <div className="chips2">
              <span className="chip2">{f.devStatus || 'státusz: nincs adat'}</span>
              <span className="chip2">Funding: {f.fundingNeed || 'nincs adat'}</span>
              {f.releaseDate && <span className="chip2">{f.releaseDate}</span>}
              {f.pricing && <span className="chip2">{f.pricing}</span>}
              {f.metrics.slice(0, 2).map((m, i) => <span key={i} className="chip2">{m.label}: {m.value} <KindTag k={m.kind} /></span>)}
            </div>
            <div className="small"><b>Lehetőség:</b> {f.opportunity}<br /><b>Kockázat:</b> {f.risk}</div>
            <div className="small"><b>Következő lépés:</b> {f.nextStep}</div>
            {keyLinks(f).length > 0 && <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{keyLinks(f).map((l) => <a key={l.label} className="lnk small" href={l.url} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</div>}
          </div>
        </article>
      ))}
    </div>
  );
}
