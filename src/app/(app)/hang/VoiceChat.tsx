'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/components/api';

type Turn = { role: string; text: string };
type Phase = 'kesz' | 'hallgat' | 'gondolkodik' | 'beszel';
type Rec = { lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number; start(): void; abort(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const PHASE: Record<Phase, string> = { kesz: 'Koppints a mikrofonra, és kérdezz.', hallgat: 'Hallgatlak…', gondolkodik: 'Utánanézek…', beszel: 'Válaszolok…' };

function recognizer(): Rec | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return C ? new C() : null;
}

/**
 * Oda-vissza beszélgetés: 🎙️ → a telefon beszédfelismerése (magyar) → kérdés a szervernek → a válasz felolvasása (magyar hang).
 * „Folyamatos beszélgetés” bekapcsolva a felolvasás után magától újra hallgat (iPhone-on ezt a próba dönti el; ha nem megy, koppintással).
 * Ha a beszédfelismerés nem elérhető, a szövegmező marad – a választ akkor is felolvassa.
 */
export function VoiceChat({ on, isAdmin, initial }: { on: boolean; isAdmin: boolean; initial: { conversationId: string | null; turns: Turn[] } }) {
  const [turns, setTurns] = useState<Turn[]>(initial.turns);
  const [conv, setConv] = useState<string | null>(initial.conversationId);
  const [phase, setPhase] = useState<Phase>('kesz');
  const [heard, setHeard] = useState('');
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState('');
  const [loop, setLoop] = useState(true);
  const [canListen, setCanListen] = useState<boolean | null>(null);
  const [speak, setSpeak] = useState(true);
  const rec = useRef<Rec | null>(null);
  const stopped = useRef(false);
  const loopRef = useRef(loop); loopRef.current = loop;
  const speakRef = useRef(speak); speakRef.current = speak;
  const convRef = useRef(conv); convRef.current = conv;
  const endRef = useRef<HTMLDivElement | null>(null);
  const freshRef = useRef(false);   // „Új beszélgetés” után a következő kérdés új beszélgetést kezd

  useEffect(() => { setCanListen(!!recognizer()); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [turns, phase]);
  useEffect(() => () => { rec.current?.abort(); if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }, []);

  const listenRef = useRef<() => void>(() => {});
  const say = useCallback((text: string, then?: () => void) => {
    if (!speakRef.current || typeof speechSynthesis === 'undefined') { then?.(); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'hu-HU';
    const hu = speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('hu'));
    if (hu) u.voice = hu;
    u.onend = () => then?.();
    u.onerror = () => then?.();
    setPhase('beszel');
    speechSynthesis.speak(u);
  }, []);

  const ask = useCallback(async (text: string, fromVoice = false) => {
    const t = text.trim();
    if (!t) return;
    const fresh = freshRef.current; freshRef.current = false;
    setMsg(''); setHeard('');
    setTurns((x) => [...x, { role: 'user', text: t }]);
    setPhase('gondolkodik');
    const r = await api<{ conversationId?: string; reply?: string; error?: string }>('/api/voice', 'POST', { text: t, conversationId: fresh ? null : convRef.current, newConversation: fresh });
    const reply = r.data?.reply ?? r.data?.error ?? 'Most nem sikerült válaszolni. Kérlek, próbáld újra.';
    if (r.data?.conversationId) setConv(r.data.conversationId);
    setTurns((x) => [...x, { role: 'assistant', text: reply }]);
    if (stopped.current) { setPhase('kesz'); return; }
    // folyamatos mód: csak ha szóban kérdeztél (begépelt kérdés után nem kapcsol be magától a mikrofon)
    say(reply, () => { setPhase('kesz'); if (r.ok && fromVoice && loopRef.current && !stopped.current) listenRef.current(); });
  }, [say]);

  const listen = useCallback(() => {
    const r = recognizer();
    if (!r) { setCanListen(false); setMsg('Ezen a telefonon / böngészőben a beszédfelismerés nem érhető el – írd be a kérdést.'); return; }
    stopped.current = false;
    rec.current?.abort();
    rec.current = r;
    r.lang = 'hu-HU'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    let final = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) final += res[0].transcript; else interim += res[0].transcript; }
      setHeard((final + ' ' + interim).trim());
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setMsg('A mikrofon nincs engedélyezve. iPhone-on: Beállítások → Safari → Mikrofon (vagy a címsor melletti „aA” → Webhely-beállítások).');
      else if (e.error === 'no-speech') setMsg('Nem hallottam semmit. Koppints újra a mikrofonra.');
      else if (e.error !== 'aborted') setMsg(`A beszédfelismerés hibát jelzett (${e.error}). Koppints újra, vagy írd be a kérdést.`);
    };
    r.onend = () => { rec.current = null; if (final.trim() && !stopped.current) void ask(final, true); else setPhase((p) => (p === 'hallgat' ? 'kesz' : p)); };
    setPhase('hallgat');
    try { r.start(); } catch { setPhase('kesz'); setMsg('A mikrofont nem sikerült elindítani. Koppints újra.'); }
  }, [ask]);
  listenRef.current = listen;

  const micTap = () => {
    if (phase === 'hallgat') { rec.current?.stop(); return; }
    if (phase === 'beszel') { speechSynthesis.cancel(); setPhase('kesz'); }
    // iPhone: a felolvasást egy koppintásnak kell „feloldania” – egy üres mondat most, hogy később magától is szólhasson
    if (typeof speechSynthesis !== 'undefined' && speakRef.current) { const w = new SpeechSynthesisUtterance(' '); w.volume = 0; speechSynthesis.speak(w); }
    listen();
  };
  const stopAll = () => {
    stopped.current = true;
    rec.current?.abort();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    setPhase('kesz'); setHeard('');
  };
  const newConv = () => { stopAll(); setTurns([]); setConv(null); freshRef.current = true; };

  if (!on) return (
    <div className="stack" data-testid="voice-off">
      <div className="card small">A hangasszisztens ki van kapcsolva. {isAdmin ? <>Bekapcsolás: <a href="/beallitasok#hangasszisztens">Beállítások → Hangasszisztens</a>.</> : 'Az admin kapcsolhatja be a Beállításokban.'}</div>
    </div>
  );

  return (
    <div className="stack" data-testid="voice-chat">
      <div className="card small muted">Próbaüzem: kérdezhetsz (levelek, döntések, játékok, feladatok, szabályok). Most még csak olvas – levelet nem küld, semmit nem módosít.</div>
      <div className="stack" style={{ gap: 8 }} data-testid="voice-turns" aria-live="polite">
        {turns.length === 0 && <div className="tiny muted">Például: „Mi van ma?”, „Mire kell ma döntenem?”, „Mit tudunk a … játékról?”</div>}
        {turns.map((t, i) => (
          <div key={i} className="card small" data-testid={t.role === 'user' ? 'voice-q' : 'voice-a'}
            style={{ marginLeft: t.role === 'user' ? 32 : 0, marginRight: t.role === 'user' ? 0 : 32, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
            <b>{t.role === 'user' ? 'Te' : 'Asszisztens'}:</b> {t.text}
          </div>))}
        {heard && <div className="card small muted" style={{ marginLeft: 32, overflowWrap: 'anywhere' }} data-testid="voice-heard">{heard}</div>}
        <div ref={endRef} />
      </div>
      <div className="stack" style={{ alignItems: 'center', gap: 6, position: 'sticky', bottom: 8 }}>
        <div className="small" role="status" data-testid="voice-phase">{PHASE[phase]}</div>
        <div className="row" style={{ gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={micTap} disabled={phase === 'gondolkodik' || canListen === false} data-testid="voice-mic"
            aria-label={phase === 'hallgat' ? 'Kész, küldés' : 'Kérdezek'} style={{ minWidth: 96, minHeight: 96, borderRadius: 48, fontSize: 36 }}>{phase === 'hallgat' ? '⏹' : '🎙️'}</button>
          <button className="btn" onClick={stopAll} data-testid="voice-stop" style={{ minHeight: 56 }}>Állj</button>
        </div>
      </div>
      {msg && <div className="alert warn small" role="alert" data-testid="voice-msg">{msg}</div>}
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); const t = typed; setTyped(''); void ask(t); }}>
        <input type="text" className="input" style={{ flex: 1, minWidth: 0 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="…vagy írd be a kérdést" maxLength={1000} data-testid="voice-input" aria-label="Kérdés" />
        <button className="btn" type="submit" disabled={phase === 'gondolkodik' || !typed.trim()} data-testid="voice-send">Küld</button>
      </form>
      <label className="checkline small"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} data-testid="voice-loop" /><span>Folyamatos beszélgetés (a válasz után magától újra hallgat)</span></label>
      <label className="checkline small"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} data-testid="voice-speak" /><span>Felolvasás</span></label>
      <button className="btn ghost small" onClick={newConv} data-testid="voice-new">Új beszélgetés</button>
      {canListen === false && <div className="tiny muted" data-testid="voice-no-rec">Ezen a böngészőn nincs beszédfelismerés – a szövegmező működik, a választ felolvassa.</div>}
    </div>
  );
}
