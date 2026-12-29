// Csak annyit néz meg a letöltött fájlból, hogy tényleg a Meta napi pénzügyi jelentése-e. Ami nem az, azt eldobjuk, és nem küldjük sehova.
export async function isReport(bytes) {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder();
    const head = (s) => /^\uFEFF?RH,\s*[^,\n]+,\s*daily_detail/.test(s);
    if (bytes.length < 30) return false;
    if (v.getUint32(0, true) !== 0x04034b50) return head(dec.decode(bytes.subarray(0, 300)));
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) return false;
    let p = v.getUint32(end + 16, true);
    for (let i = 0; i < v.getUint16(end + 10, true) && i < 2000; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) return false;
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), n = v.getUint16(p + 28, true), lh = v.getUint32(p + 42, true);
      const name = dec.decode(bytes.subarray(p + 46, p + 46 + n));
      if (/\.csv$/i.test(name) && !/(^|\/)(__MACOSX\/|\._)/.test(name)) {
        const from = lh + 30 + v.getUint16(lh + 26, true) + v.getUint16(lh + 28, true), data = bytes.subarray(from, from + size);
        if (method === 0) return head(dec.decode(data.subarray(0, 300)));
        if (method !== 8) return false;
        const rd = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        let s = '';
        while (s.length < 300) { const { done, value } = await rd.read(); if (done) break; s += dec.decode(value, { stream: true }); }
        rd.cancel().catch(() => null);
        return head(s);
      }
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
  } catch { /* olvashatatlan → nem az */ }
  return false;
}
