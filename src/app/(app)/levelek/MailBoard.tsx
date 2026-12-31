'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/components/api';
import type { Card } from '@/lib/inbox';
import type { ThreadMedia } from '@/lib/thread-media';
import { NoVideo, ThreadVideo } from '@/components/ThreadVideo';
import { Icon } from '@/components/Icon';
import { reviewStrength, STRENGTH_SHORT } from '@/lib/review-strength';
import { TAG_LABEL, type DraftTag } from '@/lib/draft-tags';
import { budapestDay, fmtDate, fmtShort } from '@/lib/time';

const PRIO: Record<string, string> = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' };
const STATE: Record<string, string> = { uj: 'Új', valaszra_var: 'Válaszra vár', kesobbre: 'Későbbre', nem_igenyel: 'Nem igényel választ', megvalaszolva: 'Megválaszolva' };
const RISK: Record<string, string> = { jogi: 'Jogi', penzugyi: 'Pénzügyi', szerzodes: 'Szerződéses', vallalas: 'Vállalás', tisztazatlan: 'Tisztázatlan' };
const CLOSED_CHIPS: [string, string][] = [['lezart', 'Lezárt'], ['kesobbre', 'Későbbre'], ['osszes', 'Összes'], ['spam', 'Spam-ellenőrzés'], ['tajekoztato', 'Elrejtett (hírlevél, kéretlen)'], ['torolt', 'Törölt']];
/** 1–2 fontos pont a kártyára: az AI által kiemelt pontok, különben az összefoglaló vagy a rövid tartalom első mondatai. */
function keyPoints(c: Card): string[] {
  if (c.key_points?.length) return c.key_points.slice(0, 2);
  if (c.summary?.points?.length) return c.summary.points.slice(-2);
  return (c.gist || '').split(/(?<=[.!?])\s+/).filter((x) => x.trim().length > 8).slice(0, 2);
}
const DL = /^(Build|itch\.io)$/;
const STORE = /^(Steam|Quest store|PlayStation|Xbox|Nintendo|App Store|Google Play|Epic)$/;
const VERDICT: Record<string, [string, string]> = { erdemes: ['Érdemes megnézni', 'b-ok'], nem: ['Nem nekünk való', 'b-bad'], bizonytalan: ['Bizonytalan', 'b-info'] };
const norm = (x: string) => x.toLowerCase().replace(/^((re|fw|fwd)\s*:\s*)+/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A kártya elsődleges címe: a játék neve (bolti adat vagy a levél témája); ha nincs, a tárgy, végül a feladó. Kitalált adat nincs. */
function cardFacts(c: Card) {
  const steam = c.store_check?.items.find((i) => i.steam)?.steam ?? null;
  const quest = c.store_check?.items.find((i) => i.quest)?.quest ?? null;
  const raw = steam?.name || c.topic || '';
  const game = raw && norm(raw) !== norm(c.subject) ? raw : '';
  const dl = (c.links ?? []).find((l) => DL.test(l.label)) ?? null;
  const store = (c.links ?? []).find((l) => STORE.test(l.label)) ?? null;
  const meta: string[] = [];
  if (steam) meta.push(steam.reviews && steam.reviews.total > 0 ? `Steam ${steam.reviews.pct}% · ${steam.reviews.total.toLocaleString('hu-HU')} ért.${reviewStrength(steam.reviews.total).level <= 1 ? ` (${STRENGTH_SHORT[reviewStrength(steam.reviews.total).level]})` : ''}` : steam.comingSoon ? 'Steam – még nem jelent meg' : 'Steam – nincs értékelés');
  else if (store) meta.push(store.label);
  if (quest && quest.rating != null) meta.push(`Quest ${quest.rating.toLocaleString('hu-HU')}★`);
  return { title: game || c.subject || c.from_name || c.from_addr || '(nincs tárgy)', hasGame: !!game, dl, steamUrl: steam?.url ?? store?.url ?? null, meta, verdict: c.store_check ? VERDICT[c.store_check.verdict] : null };
}

const dayLabel = (iso: string | null) => {
  if (!iso) return 'Korábban';
  const d = budapestDay(new Date(iso)), t = budapestDay(new Date()), y = budapestDay(new Date(Date.now() - 864e5));
  return d === t ? 'Ma' : d === y ? 'Tegnap' : 'Korábban';
};

type Due = { decisions: { id: string; title: string; decider: string; due: string; side: string; project_id: string; project_name: string }[]; overdueTodos: number; overdueDecisions: number };
export function MailBoard({ media, noVideo, waiting = null, filter, cards, counts, configProblems, due, suggestions, spamCount = 0, inboxSpamCount = 0, more = null, pendingNote = '' }: {
  /** „Rád vár” levelek – ugyanaz a szám, mint a Ma oldalon */ waiting?: { mine: number; others: number } | null; media: Record<string, ThreadMedia>; noVideo: string[]; filter: string; spamCount?: number; inboxSpamCount?: number; more?: string | null; pendingNote?: string; cards: Card[]; counts: Record<string, number>; configProblems: { code: string; message: string }[]; due: Due;
  suggestions: { id: string; project_id: string; project_name: string }[];
}) {
  const router = useRouter();
  // Dani 2026-12-22 („két-három helyen ne lehessen ugyanazt csinálni”): itt csak keresni, szűrni és megnyitni lehet.
  // Küldés és lezárás: a Ma oldalon vagy a levél oldalán; több válasz egyszerre: csak a Ma oldalon („Minden OK”).
  const answerable = cards.some((c) => c.draft_id && c.state === 'valaszra_var' && !c.hidden_at);
  const [busyId, setBusyId] = useState<string | null>(null);

  // „Új”: felül az olvasatlanok (mint a postafiókban), alatta összecsukva az elolvasott, még megválaszolatlan megkeresések
  // Dani 2026-12-22: a magas prioritású, válaszra váró levél mindig legfelül, külön szakaszban – akkor is, ha már olvasott
  const isHigh = (c: Card) => (filter === 'uj' || filter === 'dontes') && c.priority === 'surgos' && c.state === 'valaszra_var' && c.category === 'normal' && !c.hidden_at;
  const high = cards.filter(isHigh);
  const rest = cards.filter((c) => !isHigh(c));
  const readOld = filter === 'uj' ? rest.filter((c) => !c.unread) : [];
  const main = filter === 'uj' ? rest.filter((c) => c.unread) : rest;
  const groups: [string, Card[]][] = [];
  for (const c of main) {
    const k = dayLabel(c.last_inbound_at ?? c.last_message_at);
    const g = groups.find((x) => x[0] === k);
    if (g) g[1].push(c); else groups.push([k, [c]]);
  }
  const closedView = ['lezart', 'tajekoztato', 'kesobbre', 'osszes', 'torolt'].includes(filter);

  const cardItem = (c: Card) => {
    const f = cardFacts(c);
    const pts = keyPoints(c);
    const busy = busyId === c.id;
    const del = async () => { if (!confirm('Törlöd az appból ezt a levelezést? A Gmailben NEM törlődik; ha új levél jön bele, újra megjelenik.')) return;
      setBusyId(c.id); await api(`/api/threads/${c.id}/action`, 'POST', { type: 'torles' }); setBusyId(null); router.refresh(); };
    return (
      <li key={c.id} className={`pitch prio-${c.priority}${c.unread ? ' unread' : ''}`} data-testid="mail-card" data-priority={c.priority}>
        <div className="p-head">
          {c.unread && <span className="unread-dot" aria-label="olvasatlan" />}
          {f.hasGame ? <span className="p-title">{f.title}</span>
            : <Link href={`/levelek/${c.id}`} className="p-title subj stretch">{f.title}</Link>}
          <time className="p-time">{fmtShort(c.last_inbound_at ?? c.last_message_at)}</time>
          <Icon name="next" size={16} stroke={2} className="p-chev" />
        </div>
        <div className="p-by">{[c.from_name || c.from_addr, ...f.meta].filter(Boolean).join(' · ')}</div>
        {f.hasGame && <Link href={`/levelek/${c.id}`} className="p-subj subj stretch">{c.subject}</Link>}
        {pts.length > 0 && <p className="p-sum" data-testid="key-points">{pts.join(' ')}</p>}
        <div className="p-tags">
          <span className={`ptag ${c.priority}`}>{c.priority !== 'alacsony' && <Icon name="flag" size={14} />}{PRIO[c.priority]} prioritás</span>
          {f.hasGame && !f.dl && <span className="ptag">Nincs letöltés</span>}
          {c.ai_pending && <span className="ptag" data-testid="ai-pending-badge" title="Még nincs teljes választerv – nem kell kitöltened semmit">AI-feldolgozásra vár</span>}
          {c.draft_ai_fallback && <span className="ptag" data-testid="fallback-badge" title="Az AI nem volt elérhető; ez egy előre megírt, teljes válasz">Tartalék válasz</span>}
          {(c.draft_tags ?? []).map((t) => <span key={t} className="ptag info" data-testid="draft-tag" title="A válaszunkban ilyen tartalom van – érdemes ránézni">{TAG_LABEL[t as DraftTag] ?? t}</span>)}
          {c.state !== 'valaszra_var' && <span className="ptag">{c.snooze_overdue ? 'Lejárt (Későbbre)' : STATE[c.state]}</span>}
          {c.draft_source === 'utankovetes' && <span className="ptag info" data-testid="followup-badge">Utánkövetés</span>}
          {(c.draft_risk_flags ?? []).slice(0, 2).map((r) => <span key={r} className="ptag warn">{RISK[r] ?? r}</span>)}
          {c.draft_decision_deadline && <span className="ptag bad">Határidő: {fmtDate(c.draft_decision_deadline)}</span>}
          {f.verdict && <span className={`ptag ${f.verdict[1] === 'b-ok' ? 'ok' : f.verdict[1] === 'b-bad' ? 'bad' : 'info'}`} data-testid="store-verdict">{f.verdict[0]}</span>}
        </div>
        {media[c.id] ? <div className="p-video"><ThreadVideo m={media[c.id]} href={`/levelek/${c.id}`} label={f.title} /></div> : noVideo.includes(c.id) && <NoVideo />}
        {c.no_reply_suggested && c.state === 'valaszra_var' && (
          <div className="tiny muted" data-testid="noreply-suggestion">{c.no_reply_reason || 'Kéretlen ajánlat'} – általában nem válaszolunk rá.</div>
        )}
        {c.hidden_at ? (
          <div className="p-actions"><span className="tiny muted">Törölve innen (a Gmailben megvan).</span>
            <button className="pbtn" disabled={busy} onClick={async () => { setBusyId(c.id); await api(`/api/threads/${c.id}/action`, 'POST', { type: 'visszaallit' }); setBusyId(null); router.refresh(); }} data-testid="restore-thread">Visszaállítás</button></div>
        ) : (
          <div className="p-actions">
            {f.dl && <a className="cta" href={f.dl.url} target="_blank" rel="noopener noreferrer" data-testid="try-build" title={`Letölthető build: ${f.dl.url}`}>Kipróbálás<span className="sr"> – Letölthető build</span><Icon name="external" size={17} stroke={2} /></a>}
            <Link className={`pbtn${f.dl ? '' : ' accent'}`} href={`/levelek/${c.id}`} data-testid="card-open"><Icon name="mail" size={17} stroke={2} />{c.state === 'valaszra_var' && c.draft_id ? 'Levél és válasz' : 'Levél'}</Link>
            <span className="spacer" />
            <details className="moremenu">
              <summary className="iconbtn" aria-label={`További műveletek: ${c.subject}`}><Icon name="more" size={22} /></summary>
              <div className="popmenu right">
                {f.steamUrl && <a href={f.steamUrl} target="_blank" rel="noopener noreferrer">Bolti oldal</a>}
                <button className="danger" disabled={busy} aria-label={`Törlés az appból: ${c.subject}`} data-testid="list-delete" onClick={del}>Törlés az appból</button>
              </div>
            </details>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="stack">
      {configProblems.length > 0 && (
        <div className="alert bad" role="alert">
          <b>A küldés blokkolva.</b> {configProblems.map((p) => p.message).join(' ')} <Link href="/beallitasok">Beállítások ›</Link>
        </div>
      )}

      {!closedView && spamCount > 0 && (
        <Link href="/levelek?f=spam" className="alert warn small" style={{ textDecoration: 'none', display: 'block' }} data-testid="spam-alert">
          ⚠ {spamCount} levél a spamben valószínűleg nem spam – nézd át ›</Link>
      )}
      {!closedView && inboxSpamCount > 0 && (
        <Link href="/levelek?f=spam" className="alert warn small" style={{ textDecoration: 'none', display: 'block' }} data-testid="inbox-spam-alert">
          🚫 {inboxSpamCount} beérkezett levél spam-gyanús (a Claude szerint) – döntsd el, elrejtsük-e ›</Link>
      )}
      {!closedView && (
        <section aria-labelledby="dontes-h" className="mailstatus">
          <h2 id="dontes-h" className="sec" style={{ margin: '4px 0 0' }}>{waiting?.mine
            ? <Link href="/ma" className="lnk" data-testid="mail-mine">Rád vár: {waiting.mine} levél ›</Link> : <span data-testid="mail-mine">Most egy levél sem vár rád</span>}</h2>
          <div className="small muted" style={{ lineHeight: 1.6 }}>
            <Link href="/levelek?f=dontes" style={{ textDecoration: 'none' }}>Összesen <span data-testid="kpi-valasz">{counts.dontes ?? 0}</span> levél vár válaszra{(counts.ai_pending ?? 0) > 0 ? ` + ${counts.ai_pending} a Claude-nál` : ''}</Link>{waiting?.others ? <> · másnál: {waiting.others}</> : null}
            {(counts.magas ?? 0) > 0 && <> · ebből <Link href={high.length ? '#magas' : '/levelek?f=dontes#magas'} className="ball-n" style={{ textDecoration: 'none' }} data-testid="high-link">{counts.magas} magas prioritású</Link></>}
            {' · '}<Link href="/levelek?f=kesobbre" style={{ textDecoration: 'none', color: (counts.lejart ?? 0) > 0 ? 'var(--bad)' : undefined }}><span data-testid="kpi-lejart">{counts.lejart ?? 0}</span> lejárt „Későbbre”</Link>
            {(counts.ellenorzes ?? 0) > 0 && <> · <Link href="/beallitasok?f=levelezes#kuldesek" style={{ color: 'var(--warn)' }}>{counts.ellenorzes} ellenőrizendő küldés</Link></>}
          </div>
          {(counts.ai_pending ?? 0) > 0 && <div className="tiny muted" role="status" data-testid="ai-pending-status">⏳ {counts.ai_pending} levél AI-feldolgozásra vár – {pendingNote}</div>}
          {(due.decisions.length > 0 || suggestions.length > 0 || due.overdueTodos > 0 || due.overdueDecisions > 0) && (
            <details className="small" style={{ marginTop: 4 }}>
              <summary className={due.overdueDecisions + due.overdueTodos > 0 ? 'late' : 'muted'}>Projektek: {due.decisions.length} esedékes döntés{due.overdueDecisions + due.overdueTodos > 0 ? ` · ${due.overdueDecisions + due.overdueTodos} lejárt` : ''}</summary>
          {due.decisions.length > 0 && (
              <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 4 }} data-testid="due-decisions">
                {due.decisions.map((d) => (
                  <li key={d.id}><Link href={`/projektek/${d.project_id}`} style={{ textDecoration: 'none' }}>
                    <b>{d.project_name}:</b> {d.title} – dönt: {d.decider || 'nincs megadva'} · <span className={d.due < budapestDay(new Date()) ? 'late' : ''}>{fmtDate(d.due)}</span></Link></li>
                ))}
              </ul>
            )}
            {suggestions.length > 0 && (
              <ul className="small" style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 4 }} data-testid="due-suggestions">
                {suggestions.map((s) => (
                  <li key={s.id}><Link href={`/projektek/${s.project_id}`} style={{ textDecoration: 'none' }}>
                    <b>{s.project_name}:</b> levél alapján javasolt módosítás – jóváhagyásra vár ›</Link></li>
                ))}
              </ul>
            )}
            {(due.overdueTodos > 0 || due.overdueDecisions > 0) && (
              <Link href="/projektek?f=lejart" className="small late" style={{ display: 'block', marginTop: 4 }} data-testid="overdue-link">
                {due.overdueDecisions} lejárt projektdöntés · {due.overdueTodos} lejárt projektteendő ›</Link>
            )}
            </details>
          )}
        </section>
      )}

      {closedView && (
        <nav className="chips" aria-label="Lezárt nézetek">
          {CLOSED_CHIPS.map(([k, label]) => (
            <Link key={k} className="chip" href={`/levelek?f=${k}`} aria-current={filter === k ? 'true' : undefined}>{label}{k === 'tajekoztato' && counts.tajekoztato ? ` · ${counts.tajekoztato}` : ''}{k === 'spam' && spamCount + inboxSpamCount ? ` · ${spamCount + inboxSpamCount}` : ''}</Link>
          ))}
        </nav>
      )}

      {answerable && !closedView && !waiting?.mine && <Link href="/ma" className="lnk small" data-testid="approve-on-ma">Válaszok jóváhagyása a Ma oldalon ›</Link>}

      {high.length > 0 && (
        <section id="magas" className="stack mailgroup" style={{ gap: 8 }} data-testid="high-group">
          <h2 className="mailgroup-h high"><Icon name="flag" size={17} />Magas prioritás ({high.length})</h2>
          <ul className="pitchlist">{high.map((c) => cardItem(c))}</ul>
        </section>
      )}
      {main.length === 0 && high.length === 0 && <p className="empty">{filter === 'uj' ? 'Nincs olvasatlan levél.' : 'Nincs levél ebben a nézetben.'}</p>}
      {groups.map(([label, list]) => (
        <div key={label} className="stack mailgroup" style={{ gap: 8 }}>
          <h2 className="mailgroup-h">{label} ({list.length})</h2>
          <ul className="pitchlist" data-testid="mail-list">
            {list.map((c) => cardItem(c))}
          </ul>
        </div>
      ))}
      {readOld.length > 0 && (
        <details className="readold" data-testid="read-old">
          <summary className="small">Elolvasva, még nincs válasz ({readOld.length})</summary>
          <ul className="pitchlist">{readOld.map((c) => cardItem(c))}</ul>
        </details>
      )}

      {more && <Link href={more} scroll={false} className="btn ghost" style={{ alignSelf: 'center' }} data-testid="load-more">Továbbiak betöltése</Link>}
    </div>
  );
}
