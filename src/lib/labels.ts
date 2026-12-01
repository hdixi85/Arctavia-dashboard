// Kliens- és szerveroldalon is használható címkék (nincs I/O).
export const BALL_LABEL = { nalunk: 'Nálunk', naluk: 'Partnernél', kulso: 'Külső félnél' } as const;
export const STATUS_LABEL = { aktiv: 'Aktív', lezart: 'Lezárt', archivalt: 'Archivált', elvetett: 'Elvetett' } as const;
export const PRIORITY_LABEL = { surgos: 'Magas', fontos: 'Közepes', alacsony: 'Alacsony' } as const;
export const EVIDENCE_LABEL = { nincs: 'Nincs', gyenge: 'Gyenge', kozepes: 'Közepes', eros: 'Erős' } as const;
export const RISK_LABEL = { rendben: 'Rendben', kockazatos: 'Kockázatos', adat_hianyzik: 'Adat hiányzik' } as const;
export const RISK_COLOR = { rendben: 'var(--ok)', kockazatos: 'var(--bad)', adat_hianyzik: 'var(--warn)' } as const;
export const DECISION_COLOR: Record<string, string> = { 'Tárgyaljuk': 'var(--ok)', 'Kérjünk adatot': 'var(--warn)', 'Csak feltételekkel': 'var(--warn)', 'Tegyük félre': 'var(--muted)' };
export const RECURRENCE_LABEL = { egyszeri: 'Egyszeri', naponta: 'Naponta', munkanaponta: 'Munkanaponta', hetente: 'Hetente', havonta: 'Havonta' } as const;
export const EVENT_LABEL: Record<string, string> = {
  letrehozva: 'Létrehozva', jegyzet: 'Jegyzet', allapot: 'Módosítás', dontes: 'Döntés', level: 'Levél', teendo: 'Teendő',
  emlekezteto: 'Emlékeztető', torolve: 'Kukába téve', visszaallitva: 'Visszaállítva', atalakitva: 'Futó projektté alakítva', elemzes: 'Pénzügyi elemzés', piacelemzes: 'Piacelemzés',
};
/** datetime-local mező értéke (a böngésző helyi idejében) → ISO; a telefon időzónáját használja. */
export const localToIso = (v: string) => (v ? new Date(v).toISOString() : null);
export const isoToLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
