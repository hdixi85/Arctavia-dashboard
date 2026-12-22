'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/components/api';

type Turn = { role: string; text: string };
type Waiting = { id: string; readback: string; execute_at: string };
type Memory = { id: string; text: string };
const hhmm = (s: string) => new Date(s).toLocaleTimeString('hu-HU', { timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit' });
type Phase = 'kesz' | 'hallgat' | 'gondolkodik' | 'beszel';
type Rec = { lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number; start(): void; abort(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const PHASE: Record<Phase, string> = { kesz: 'Koppints a mikrofonra, és kérdezz.', hallgat: 'Hallgatlak…', gondolkodik: 'Utánanézek…', beszel: 'Válaszolok…' };

/** A telepített magyar hangok közül a legjobb: prémium / továbbfejlesztett előre (iPhone: Beállítások → Kisegítő lehetőségek → Felolvasott tartalom → Hangok). */
const voiceScore = (v: SpeechSynthesisVoice) => (/premium/i.test(v.voiceURI + v.name) ? 4 : 0) + (/enhanced|tov[aá]bbfejlesztett|neural|natural/i.test(v.voiceURI + v.name) ? 2 : 0) + (v.localService ? 0.5 : 0);
function huVoices(): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === 'undefined') return [];
  return speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('hu')).sort((a, b) => voiceScore(b) - voiceScore(a));
}
/** Mondatonként (a nagyon rövideket összevonva) – a hosszú szöveg egyben sok telefonon akadozik. */
export function sentences(text: string): string[] {
  const parts = text.replace(/\s+/g, ' ').split(/(?<=[.!?…:;])\s+/).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) { if (out.length && (out[out.length - 1].length < 25 || p.length < 12)) out[out.length - 1] += ' ' + p; else out.push(p); }
  return out.length ? out : [text];
}
/** Felhős (prémium) felolvasáshoz: az első darab egy mondat (hamar megszólal), a többi kb. 400 karakteres csomag (kevesebb kérés). */
export function cloudChunks(text: string, max = 400): string[] {
  const out: string[] = [];
  for (const s0 of sentences(text)) {
    for (let s = s0; s; ) {          // nagyon hosszú mondat: szóhatáron vágva
      let part = s;
      if (s.length > 2000) { const cut = s.lastIndexOf(' ', 2000); part = s.slice(0, cut > 0 ? cut : 2000); }
      s = s.slice(part.length).trim();
      if (out.length > 1 && out[out.length - 1].length + part.length + 1 <= max) out[out.length - 1] += ' ' + part;
      else if (out.length === 1 && out[0].length + part.length + 1 <= 60) out[0] += ' ' + part;
      else out.push(part);
    }
  }
  return out.length ? out : [text];
}
/** iPhone: a hanglejátszót egy koppintásnak kell „feloldania” – egy 50 ms-os néma WAV-val (utána a válasz magától is szólhat). */
let silentWav = '';
function silent(): string {
  if (silentWav) return silentWav;
  const n = 400, b = new Uint8Array(44 + n), dv = new DataView(b.buffer);
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); w(36, 'data'); dv.setUint32(40, n, true);
  b.fill(128, 44);
  silentWav = 'data:audio/wav;base64,' + btoa(String.fromCharCode(...b));
  return silentWav;
}
type Provider = 'telefon' | 'google' | 'elevenlabs';
const PROVIDER_NAME: Record<Provider, string> = { telefon: 'Telefon hangja', google: 'Google (prémium)', elevenlabs: 'ElevenLabs (prémium)' };
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* privát mód */ } } };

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
export function VoiceChat({ on, isAdmin, initial, tts = { google: false, elevenlabs: false } }: { on: boolean; isAdmin: boolean; initial: { conversationId: string | null; turns: Turn[]; waiting: Waiting[]; memories: Memory[] }; tts?: { google: boolean; elevenlabs: boolean } }) {
  const [turns, setTurns] = useState<Turn[]>(initial.turns);
  const [conv, setConv] = useState<string | null>(initial.conversationId);
  const [phase, setPhase] = useState<Phase>('kesz');
  const [heard, setHeard] = useState('');
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState('');
  const [loop, setLoop] = useState(true);
  const [canListen, setCanListen] = useState<boolean | null>(null);
  const [speak, setSpeak] = useState(true);
  const [pending, setPending] = useState<{ id: string; readback: string } | null>(null);   // felolvasott javaslat – „igen”-re vár
  const [waiting, setWaiting] = useState<Waiting[]>(initial.waiting);
  const [mems, setMems] = useState<Memory[]>(initial.memories);
  const [voices, setVoices] = useState<{ uri: string; name: string }[]>([]);
  const [voiceUri, setVoiceUri] = useState('');   // '' = a legjobb elérhető magyar hang
  const [rate, setRate] = useState(1);
  const [provider, setProvider] = useState<Provider>('telefon');
  const [cloud, setCloud] = useState<{ id: string; name: string }[]>([]);
  const [cloudErr, setCloudErr] = useState('');
  const [cloudVoice, setCloudVoice] = useState('');
  const providerRef = useRef(provider); providerRef.current = provider;
  const cloudVoiceRef = useRef(cloudVoice); cloudVoiceRef.current = cloudVoice;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sayToken = useRef(0);   // minden új felolvasás / „Állj” növeli – a régi lejátszás nem folytatódik
  const voiceRef = useRef(voiceUri); voiceRef.current = voiceUri;
  const rateRef = useRef(rate); rateRef.current = rate;
  const rec = useRef<Rec | null>(null);
  const stopped = useRef(false);
  const loopRef = useRef(loop); loopRef.current = loop;
  const speakRef = useRef(speak); speakRef.current = speak;
  const convRef = useRef(conv); convRef.current = conv;
  const endRef = useRef<HTMLDivElement | null>(null);
  const freshRef = useRef(false);   // „Új beszélgetés” után a következő kérdés új beszélgetést kezd

  useEffect(() => { setCanListen(!!recognizer()); }, []);
  // a hangok listája később töltődik be (voiceschanged); a választás és a tempó ezen a telefonon megmarad
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    setVoiceUri(store.get('hang.voice') ?? '');
    const r = Number(store.get('hang.rate')); if (r >= 0.7 && r <= 1.3) setRate(r);
    const load = () => setVoices(huVoices().map((v) => ({ uri: v.voiceURI, name: v.name })));
    load();
    speechSynthesis.addEventListener?.('voiceschanged', load);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', load);
  }, []);
  // hangforrás: a mentett, ha még elérhető; különben az első prémium (ha van kulcs), különben a telefoné
  useEffect(() => {
    const saved = store.get('hang.provider') as Provider | null;
    const ok = (p: Provider | null): p is Provider => p === 'telefon' || (!!p && (p === 'google' || p === 'elevenlabs') && tts[p]);
    setProvider(ok(saved) ? saved : tts.google ? 'google' : tts.elevenlabs ? 'elevenlabs' : 'telefon');
  }, [tts]);
  useEffect(() => {
    setCloud([]); setCloudErr('');
    if (provider === 'telefon') return;
    let live = true;
    void api<{ voices?: { id: string; name: string }[]; error?: string }>(`/api/voice/tts?provider=${provider}`).then((r) => {
      if (!live) return;
      if (!r.ok || !r.data?.voices?.length) { setCloudErr(r.data?.error ?? 'Nem sikerült betölteni a hangokat.'); return; }
      setCloud(r.data.voices);
      const saved = store.get(`hang.cvoice.${provider}`);
      setCloudVoice(r.data.voices.some((v) => v.id === saved) ? saved! : r.data.voices[0].id);
    });
    return () => { live = false; };
  }, [provider]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [turns, phase]);
  useEffect(() => () => { rec.current?.abort(); sayToken.current++; audioRef.current?.pause(); if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel(); }, []);

  const refresh = useCallback(async () => {
    const g = await api<{ waiting?: Waiting[]; memories?: Memory[] }>('/api/voice');
    if (g.ok) { setWaiting(g.data.waiting ?? []); setMems(g.data.memories ?? []); }
  }, []);
  const cancelSend = async (id: string) => {
    const r = await api<{ error?: string; waiting?: Waiting[] }>(`/api/voice/waiting/${id}`, 'DELETE');
    if (r.ok) { setWaiting(r.data.waiting ?? []); setMsg('Visszavonva – nem megy ki.'); } else { setMsg(r.data?.error ?? 'Nem sikerült.'); void refresh(); }
  };
  const delMem = async (id: string) => {
    const r = await api(`/api/voice/memories/${id}`, 'DELETE');
    if (r.ok) setMems((m) => m.filter((x) => x.id !== id));
  };
  const listenRef = useRef<() => void>(() => {});
  const player = () => (audioRef.current ??= new Audio());
  /** Minden felolvasás leállítása (prémium + telefon). */
  const hush = useCallback(() => {
    sayToken.current++;
    const a = audioRef.current; if (a) { a.onended = null; a.onerror = null; a.pause(); }
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }, []);
  /** Koppintáskor: prémium módban a lejátszó feloldása (iPhone), telefon módban egy néma mondat. */
  const unlock = () => {
    if (!speakRef.current) return;
    if (providerRef.current !== 'telefon') { const a = player(); a.src = silent(); void a.play().catch(() => {}); }
    else if (typeof speechSynthesis !== 'undefined') { const w = new SpeechSynthesisUtterance(' '); w.volume = 0; speechSynthesis.speak(w); }
  };
  const phoneSay = useCallback((text: string, then?: () => void) => {
    if (typeof speechSynthesis === 'undefined') { then?.(); return; }
    speechSynthesis.cancel();
    const list = huVoices();
    const voice = list.find((v) => v.voiceURI === voiceRef.current) ?? list[0];
    const parts = sentences(text);
    let done = false;
    const finish = () => { if (!done) { done = true; then?.(); } };
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = 'hu-HU';
      if (voice) u.voice = voice;
      u.rate = rateRef.current;
      if (i === parts.length - 1) u.onend = finish;
      u.onerror = finish;
      speechSynthesis.speak(u);
    });
    setPhase('beszel');
  }, []);
  /** Felolvasás: prémium hangon darabonként (a következő darab már töltődik, amíg az előző szól); bármilyen hibánál a telefon hangján folytatja. */
  const say = useCallback((text: string, then?: () => void) => {
    if (!speakRef.current) { then?.(); return; }
    hush();
    const p = providerRef.current, v = cloudVoiceRef.current;
    if (p === 'telefon' || !v) { phoneSay(text, then); return; }
    const my = sayToken.current;
    const chunks = cloudChunks(text);
    const got: Promise<string>[] = [];
    const get = (i: number) => (got[i] ??= fetch('/api/voice/tts', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: p, voice: v, text: chunks[i], rate: rateRef.current }) })
      .then(async (r) => { if (!r.ok) { const j = (await r.json().catch(() => null)) as { error?: string } | null; throw new Error(j?.error ?? `hiba ${r.status}`); } return URL.createObjectURL(await r.blob()); }));
    const fallback = (i: number, why: string) => {
      if (my !== sayToken.current) return;
      setMsg(`A prémium hang most nem szól (${why}) – a telefon hangján folytatom.`);
      phoneSay(chunks.slice(i).join(' '), then);
    };
    setPhase('beszel');
    const play = async (i: number): Promise<void> => {
      if (my !== sayToken.current) return;
      if (i >= chunks.length) { then?.(); return; }
      let url: string;
      try { url = await get(i); } catch (e) { fallback(i, (e as Error).message); return; }
      if (i + 1 < chunks.length) get(i + 1).catch(() => {});
      if (my !== sayToken.current) { URL.revokeObjectURL(url); return; }
      const a = player();
      a.onended = () => { URL.revokeObjectURL(url); void play(i + 1); };
      a.onerror = () => { URL.revokeObjectURL(url); fallback(i, 'lejátszási hiba'); };
      a.src = url;
      try { await a.play(); } catch { a.onended = null; a.onerror = null; fallback(i, 'a telefon nem engedte lejátszani'); }
    };
    void play(0);
  }, [hush, phoneSay]);

  const ask = useCallback(async (text: string, fromVoice = false) => {
    const t = text.trim();
    if (!t) return;
    const fresh = freshRef.current; freshRef.current = false;
    setMsg(''); setHeard('');
    setTurns((x) => [...x, { role: 'user', text: t }]);
    setPhase('gondolkodik');
    setPending(null);
    const r = await api<{ conversationId?: string; reply?: string; error?: string; action?: { id: string; status: string; readback?: string } }>('/api/voice', 'POST', { text: t, conversationId: fresh ? null : convRef.current, newConversation: fresh });
    const reply = r.data?.reply ?? r.data?.error ?? 'Most nem sikerült válaszolni. Kérlek, próbáld újra.';
    if (r.data?.conversationId) setConv(r.data.conversationId);
    if (r.data?.action?.status === 'javasolt') setPending({ id: r.data.action.id, readback: r.data.action.readback ?? '' });
    // jóváhagyás / megjegyzés után frissül a várakozó levelek és az emlékek listája
    if (r.data?.action || /megjegyzes|kuldes_visszavonasa/.test(JSON.stringify((r.data as { tools?: string[] })?.tools ?? []))) void refresh();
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
    if (phase === 'beszel') { hush(); setPhase('kesz'); }
    // iPhone: a felolvasást egy koppintásnak kell „feloldania”, hogy később magától is szólhasson
    unlock();
    listen();
  };
  const stopAll = () => {
    stopped.current = true;
    rec.current?.abort();
    hush();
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
      <div className="card small muted" data-testid="voice-info">{isAdmin
        ? <>Kérdezhetsz, és szóban intézhetsz is: levél elküldése vagy átírása, szabály („mostantól…”), feladat, jegyzet, döntés, lezárás. <b>Minden végrehajtás előtt felolvassa a pontos tartalmat, és csak az „igen”-edre csinálja meg.</b> A levél 10 perc múlva megy ki – addig visszavonható.</>
        : <>Kérdezhetsz (levelek, döntések, játékok, feladatok, szabályok). Csapattagként szóban nem hajt végre semmit – azt az appban lehet.</>}</div>
      <button className="btn small" onClick={() => { unlock(); void ask('Mi a helyzet ma, és mit javasolsz?'); }} disabled={phase === 'gondolkodik'} data-testid="voice-daily">☀️ Napi összefoglaló</button>
      <div className="stack" style={{ gap: 8 }} data-testid="voice-turns" aria-live="polite">
        {turns.length === 0 && <div className="tiny muted">Például: „Mi van ma?”, „Mire kell ma döntenem?”, „Mit tudunk a … játékról?”</div>}
        {turns.map((t, i) => (
          <div key={i} className="card small" data-testid={t.role === 'user' ? 'voice-q' : 'voice-a'}
            style={{ marginLeft: t.role === 'user' ? 32 : 0, marginRight: t.role === 'user' ? 0 : 32, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
            <b>{t.role === 'user' ? 'Te' : 'Asszisztens'}:</b> {t.text}
          </div>))}
        {pending && (
          <div className="card small" data-testid="voice-pending" style={{ borderColor: 'var(--warn)' }}>
            <b>Jóváhagyásra vár:</b> mondd, hogy „igen” vagy „nem” – vagy koppints.
            <div className="row" style={{ gap: 8, marginTop: 8 }}>
              <button className="btn primary small" onClick={() => { unlock(); void ask('igen'); }} disabled={phase === 'gondolkodik'} data-testid="voice-yes">Igen, mehet</button>
              <button className="btn small" onClick={() => { unlock(); void ask('nem'); }} disabled={phase === 'gondolkodik'} data-testid="voice-no">Nem</button>
            </div>
          </div>)}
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
      <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); unlock(); const t = typed; setTyped(''); void ask(t); }}>
        <input type="text" className="input" style={{ flex: 1, minWidth: 0 }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="…vagy írd be a kérdést" maxLength={1000} data-testid="voice-input" aria-label="Kérdés" />
        <button className="btn" type="submit" disabled={phase === 'gondolkodik' || !typed.trim()} data-testid="voice-send">Küld</button>
      </form>
      <label className="checkline small"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} data-testid="voice-loop" /><span>Folyamatos beszélgetés (a válasz után magától újra hallgat)</span></label>
      <label className="checkline small"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} data-testid="voice-speak" /><span>Felolvasás</span></label>
      {speak && (
        <div className="row small" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="voice-tts">
          <label>Hang forrása: <select value={provider} onChange={(e) => { hush(); setPhase('kesz'); const p = e.target.value as Provider; setProvider(p); store.set('hang.provider', p); }} data-testid="voice-provider">
            {(['telefon', 'google', 'elevenlabs'] as Provider[]).map((p) => <option key={p} value={p} disabled={p !== 'telefon' && !tts[p]}>{PROVIDER_NAME[p]}{p !== 'telefon' && !tts[p] ? ' – nincs kulcs' : ''}</option>)}
          </select></label>
          {provider !== 'telefon' && (cloudErr ? <span className="tiny" style={{ color: 'var(--warn)' }} data-testid="voice-cloud-err">{cloudErr}</span>
            : <label>Hang: <select value={cloudVoice} onChange={(e) => { setCloudVoice(e.target.value); store.set(`hang.cvoice.${provider}`, e.target.value); }} data-testid="voice-cloud-voice" style={{ maxWidth: 220 }} disabled={!cloud.length}>
              {cloud.length === 0 && <option value="">betöltés…</option>}
              {cloud.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select></label>)}
          {provider === 'telefon' && <label>Hang: <select value={voiceUri} onChange={(e) => { setVoiceUri(e.target.value); store.set('hang.voice', e.target.value); }} data-testid="voice-voice" style={{ maxWidth: 220 }}>
            <option value="">Legjobb elérhető{voices[0] ? ` (${voices[0].name})` : ''}</option>
            {voices.map((v) => <option key={v.uri} value={v.uri}>{v.name}</option>)}
          </select></label>}
          <label>Tempó: <select value={String(rate)} onChange={(e) => { setRate(Number(e.target.value)); store.set('hang.rate', e.target.value); }} data-testid="voice-rate">
            <option value="0.9">lassabb</option><option value="1">normál</option><option value="1.1">gyorsabb</option>
          </select></label>
          <button type="button" className="btn ghost small" onClick={() => { unlock(); say(provider === 'telefon' ? 'Szia! Így hangzom. Ha akadozom, válassz másik hangot, vagy tölts le továbbfejlesztett magyar hangot.' : 'Szia! Ez a prémium hangom. Mit nézzünk meg ma? Ha jobban tetszik egy másik hang, válaszd ki a listából.', () => setPhase('kesz')); }} data-testid="voice-test">▶ Próba</button>
          {provider === 'telefon' && voices.length === 0 && <span className="tiny muted">Ezen az eszközön nem látok magyar hangot.</span>}
          {provider !== 'telefon' && <div className="tiny muted" style={{ flexBasis: '100%' }} data-testid="voice-cloud-note">Prémium hang: a szöveget szó szerint olvassa fel; a díja a hangasszisztens havi keretébe számít. Ha nem szól, magától a telefon hangjára vált.</div>}
          {provider === 'telefon' && <div className="tiny muted" style={{ flexBasis: '100%' }}>Szebb hang iPhone-on: Beállítások → Kisegítő lehetőségek → Felolvasott tartalom → Hangok → Magyar – ha van „továbbfejlesztett” változat, töltsd le, utána itt válaszd ki.</div>}
        </div>)}
      <button className="btn ghost small" onClick={newConv} data-testid="voice-new">Új beszélgetés</button>
      {waiting.length > 0 && (
        <div className="card small stack" style={{ gap: 6 }} data-testid="voice-waiting">
          <b>Kimenő levelek ({waiting.length}) – még visszavonhatók</b>
          {waiting.map((w) => (
            <div key={w.id} className="row" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }} data-testid="voice-waiting-item">
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{w.readback.split('. Címzett')[0].replace(/^Levél elküldése: /, '')} · kimegy {hhmm(w.execute_at)}-kor</span>
              <button className="btn danger small" onClick={() => void cancelSend(w.id)} data-testid="voice-cancel">Visszavonás</button>
            </div>))}
        </div>)}
      <details className="card small" data-testid="voice-memories">
        <summary>Amit megjegyeztem ({mems.length})</summary>
        {mems.length === 0 ? <div className="tiny muted">Még semmi. Mondd például: „Jegyezd meg, hogy reggel röviden kérem az összefoglalót.”</div> : (
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {mems.map((m) => <li key={m.id} style={{ overflowWrap: 'anywhere' }} data-testid="voice-memory">{m.text} <button className="btn ghost small" onClick={() => void delMem(m.id)} data-testid="voice-memory-del">Törlés</button></li>)}
          </ul>)}
      </details>
      {canListen === false && <div className="tiny muted" data-testid="voice-no-rec">Ezen a böngészőn nincs beszédfelismerés – a szövegmező működik, a választ felolvassa.</div>}
    </div>
  );
}
