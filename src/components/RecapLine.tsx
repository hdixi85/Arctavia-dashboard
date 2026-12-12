/** 🧵 „Eddig” – a chat (Claude) által írt rövid összefoglaló a hosszú levelezésről (4+ levél). */
export function RecapLine({ c }: { c: { recap?: { text: string; messageId: string; count: number } | null; last_message_id?: string | null } }) {
  if (!c.recap?.text) return null;
  const stale = !!c.last_message_id && c.recap.messageId !== c.last_message_id;
  return <div className="small recap" data-testid="recap">🧵 <b>Eddig ({c.recap.count} levél):</b> {c.recap.text}{stale && <span className="tiny muted"> (a legutóbbi levél még nincs benne)</span>}</div>;
}
