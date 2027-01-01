'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, newKey } from './api';
import { flash } from './Flash';

export type PreviewData = {
  draftId: string; threadId: string; version: number; expectedLastMessageId: string;
  from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string;
  problems: { code: string; message: string }[]; blockers: string[]; individualReasons: string[]; riskFlags: string[];
  markCopy?: 'cc' | 'bcc' | 'cimzett' | null;
  optedOut?: string[];
};
const MARK_COPY: Record<string, string> = { cc: 'másolatban (CC)', bcc: 'titkos másolatban (BCC)', cimzett: 'címzettként' };
export type Outcome = { ok: boolean; status: string; code?: string; message: string; jobId?: string; draftId: string };

const REASON: Record<string, string> = {
  ismeretlen_cimzett: 'Ismeretlen címzett (nem szerepel a levelezésben)',
  frissult_szal: 'Ez a válasz még az új levél előtt készült – előbb írasd át, hogy az új levelet is figyelembe vegye',
  kockazat: 'Jogi, pénzügyi, szerződéses vagy vállalást igénylő téma',
  kezi_tervezet: 'Kézi tervezet',
  leiratkozott: 'A címzett kérte, hogy ne keressük (leiratkozási lista)',
  dontes_utkozik: 'A döntésed mást mond, mint ez a levél (továbbvitted, de ez elutasítás – vagy az elutasítás már folyamatban van)',
  atiras_var: 'Átírást kértél („Mit változtassak?”), és az még nem készült el',
};

export function statusBadge(s: string) {
  const map: Record<string, [string, string]> = {
    elkuldve: ['Elküldve', 'b-ok'], sikertelen: ['Sikertelen', 'b-bad'], ellenorzes_alatt: ['Ellenőrzés alatt', 'b-warn'],
    elutasitva: ['Nem küldtük el', 'b-bad'], bizonytalan: ['Nem tudni', 'b-warn'], mar_jovahagyva: ['Már jóváhagyva', 'b-info'], kuldes_alatt: ['Küldés alatt', 'b-info'], sorban: ['Sorban', 'b-info'],
  };
  const [t, c] = map[s] ?? [s, ''];
  return <span className={`badge ${c}`}>{t}</span>;
}

/**
 * Küldés előtti előnézet és rögzített jóváhagyás. Mutatja a tényleges címzetteket és Márk másolatát (CC vagy BCC).
 * Sikeres küldés után magától bezárul (Dani 2026-12-27); hiba vagy bizonytalan küldés esetén nyitva marad. onSent: hová tovább (alapból onDone).
 * mode='egyedi': megnyitott levélnézetből; mode='lista': kártyáról (kockázatos esetben a levél megnyitását kéri).
 */
export function SendSheet({ draftId, mode, onClose, onDone, onSent }: { draftId: string; mode: 'egyedi' | 'lista'; onClose: () => void; onDone: () => void; onSent?: () => void }) {
  const [pv, setPv] = useState<PreviewData | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  const [ack, setAck] = useState(false);
  const key = useRef(newKey('s'));
  const sent = useRef(false);

  // Dani 2027-01-01 („Ez nem tolt be”): megszakadt vagy néma kérés nem hagyhatja itt a „betöltése…” feliratot – egyszer magától újrapróbálja, utána gomb
  const [round, setRound] = useState(0);
  const [loadErr, setLoadErr] = useState('');
  useEffect(() => {
    let gone = false;
    void (async () => {
      const get = () => api<PreviewData & { error?: string }>(`/api/drafts/${draftId}/preview`, 'GET', undefined, 12_000);
      let r = await get();
      if (r.status === 0 && !gone) r = await get();
      if (gone) return;
      if (r.ok && r.data?.draftId) setPv(r.data); else setLoadErr(r.data?.error ?? 'Az előnézet nem töltődött be.');
    })();
    return () => { gone = true; };
  }, [draftId, round]);

  const blocked = !pv || pv.problems.length > 0 || pv.blockers.length > 0 || pv.individualReasons.includes('frissult_szal') || (mode === 'lista' && pv.individualReasons.length > 0) || (!!pv.optedOut?.length && !ack);

  async function send() {
    if (!pv || sent.current) return; // dupla koppintás ellen
    sent.current = true; setBusy(true);
    const r = await api<Outcome & { error?: string }>(`/api/drafts/${draftId}/send`, 'POST', {
      version: pv.version, expectedLastMessageId: pv.expectedLastMessageId, idempotencyKey: key.current, mode,
      ...(pv.optedOut?.length && ack ? { optOutAck: pv.optedOut } : {}),
    });
    setBusy(false);
    if (r.data?.status === 'elkuldve') { flash('Elküldve'); onClose(); (onSent ?? onDone)(); return; }
    // megszakadt kapcsolat: nem tudjuk, elment-e. Az újrapróbálás ugyanazzal a kulccsal megy, ezért kétszer nem küldheti el.
    if (!r.data?.status && (r.status === 0 || r.status >= 500)) {
      sent.current = false;
      setOut({ ok: false, status: 'bizonytalan', message: 'Megszakadt a kapcsolat, ezért nem tudom, elment-e a levél. Nyomd meg újra nyugodtan: kétszer nem megy ki.', draftId });
      return;
    }
    setOut(r.data?.status ? r.data : { ok: false, status: 'elutasitva', message: r.data?.error ?? 'Hiba', draftId });
    if (r.data?.status === 'elutasitva') sent.current = false;
  }
  /** Dani 2026-12-28: új levélnél ne zsákutca legyen – a Claude az új levéllel együtt írja át a választ (levelet nem küld). */
  async function rewrite() {
    if (!pv || busy) return;
    setBusy(true); setErr('');
    const r = await api<{ error?: string }>(`/api/threads/${pv.threadId}/coach`, 'POST', { text: 'A válasz óta új levél került a levelezésbe. Olvasd el a teljes levelezést, és írd át a választ úgy, hogy az új levelet is figyelembe vegye; ami a mostani válaszból továbbra is érvényes, maradjon benne.' });
    setBusy(false);
    if (!r.ok) { setErr(r.data?.error ?? 'Nem sikerült – próbáld újra.'); return; }
    flash('A Claude átírja az új levéllel együtt'); onClose(); onDone();
  }
  async function reconcile() {
    if (!out?.jobId) return;
    setBusy(true);
    const r = await api<Outcome>(`/api/jobs/${out.jobId}/reconcile`, 'POST', {});
    setBusy(false); setOut(r.data);
  }

  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label="Küldés jóváhagyása" onClick={(e) => { if (e.target === e.currentTarget && !busy) { if (out) onDone(); onClose(); } }}>
      <div className="sheet">
        <div className="row sheet-head"><button className="btn ghost small" aria-label="Vissza" data-testid="sheet-back" onClick={() => { if (out) onDone(); onClose(); }}>‹ Vissza</button><h2>OK és küldés</h2><span className="spacer" /><button className="btn ghost small" onClick={() => { if (out) onDone(); onClose(); }}>Bezár</button></div>
        {err && <div className="alert bad">{err}</div>}
        {!pv && !loadErr && <p className="muted">Előnézet betöltése…</p>}
        {!pv && loadErr && <div className="alert bad stack" role="alert" data-testid="preview-error"><div>{loadErr} A levél nem ment ki.</div>
          <button className="btn small" onClick={() => { setLoadErr(''); setRound((n) => n + 1); }} data-testid="preview-retry">Újra</button></div>}
        {pv && (
          <>
            <dl className="kv" aria-label="Tényleges címzettek">
              <dt>Feladó</dt><dd>{pv.from}</dd>
              <dt>Címzett</dt><dd data-testid="pv-to">{pv.to.join(', ')}</dd>
              {pv.cc.length > 0 && (<><dt>Másolat (CC)</dt><dd data-testid="pv-cc">{pv.cc.join(', ')}</dd></>)}
              {pv.bcc.length > 0 && (<><dt>Titkos másolat</dt><dd data-testid="pv-bcc">{pv.bcc.join(', ')}</dd></>)}
              <dt>Márk</dt><dd data-testid="pv-mark">{pv.markCopy ? MARK_COPY[pv.markCopy] : 'nem kap másolatot (ennél a levélnél kivetted)'}</dd>
              <dt>Tárgy</dt><dd>{pv.subject}</dd>
            </dl>
            <details open={mode === 'lista'}><summary className="small muted">Elküldendő szöveg</summary>
              <div className="msg"><pre>{pv.body}</pre></div>
            </details>
            {pv.problems.map((p) => <div key={p.code} className="alert bad" role="alert">Beállítási hiba: {p.message} <Link href="/beallitasok">Beállítások ›</Link></div>)}
            {pv.blockers.map((b) => <div key={b} className="alert bad" role="alert">{b}</div>)}
            {pv.individualReasons.length > 0 && (
              <div className="alert warn">
                {mode === 'lista' ? 'Ezt a levelet a megnyitott levélnézetből kell jóváhagyni: ' : 'Figyelem: '}
                {pv.individualReasons.map((r) => REASON[r] ?? r).join('; ')}.
              </div>
            )}
            {mode === 'egyedi' && !!pv.optedOut?.length && (
              <div className="alert bad stack" style={{ gap: 6 }} data-testid="pv-optout">
                <div><b>Leiratkozott címzett:</b> {pv.optedOut.join(', ')} – kérte, hogy ne keressük.</div>
                <label className="checkline"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="pv-optout-ack" />
                  <span>Tudom. Ő írt nekünk, és erre a levélre válasz kell (nem megkeresés, nem hírlevél).</span></label>
              </div>
            )}
            {out && (
              <div className={`alert ${out.ok ? 'ok' : out.status === 'ellenorzes_alatt' || out.status === 'bizonytalan' ? 'warn' : 'bad'}`} role="status" data-testid="send-result">
                {statusBadge(out.status)} {out.message}
                {out.status === 'ellenorzes_alatt' && <div style={{ marginTop: 8 }}><button className="btn small" disabled={busy} onClick={reconcile}>Visszaellenőrzés az elküldött levelek között</button></div>}
              </div>
            )}
            {mode === 'lista' && pv.individualReasons.length > 0 && !out ? <Link className="btn primary" href={`/levelek/${pv.threadId}`} data-testid="open-letter">Megnézem a levelet</Link>
              : pv.individualReasons.includes('frissult_szal') && !out ? (
              <button className="btn primary" disabled={busy} onClick={rewrite} data-testid="rewrite-new-mail">{busy ? 'Kérem…' : 'Írasd át az új levéllel együtt'}</button>
            ) : !out?.ok && out?.status !== 'ellenorzes_alatt' && out?.status !== 'mar_jovahagyva' && (
              <button className="btn primary" disabled={blocked || busy} onClick={send} data-testid="confirm-send">
                {busy ? 'Küldés…' : `Igen, elküldöm (${pv.to.length + pv.cc.length} címzett${pv.bcc.length ? ' + BCC' : ''})`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
