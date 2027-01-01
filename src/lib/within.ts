/** A megadott időn belüli eredmény, különben null; a késve jövő hiba sem marad kezeletlen. */
export async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  p.catch(() => {});
  let t: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([p, new Promise<null>((ok) => { t = setTimeout(() => ok(null), ms); })]); } finally { clearTimeout(t); }
}
