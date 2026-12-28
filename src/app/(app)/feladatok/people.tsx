export type Person = { id: string; name: string; role: string };
export const personLabel = (p: Person) => (p.role === 'tesztelo' ? `${p.name} (Tesztelő)` : p.name);
/** Mit lát a Tesztelő a feladatból (Dani 2026-12-28: levél tartalma nélkül) – a kiosztó előre tudja. */
export const TesterHint = ({ reason = false }: { reason?: boolean }) => (
  <div className="tiny muted" data-testid="tester-hint">A tesztelő a Tesztelés oldalán {reason ? 'a címet, a részleteket, a határidőt és az üzenetedet látja' : 'csak a címet, a határidőt és az üzenetedet látja, a levelet nem'}. Értesítést kap róla.</div>
);
