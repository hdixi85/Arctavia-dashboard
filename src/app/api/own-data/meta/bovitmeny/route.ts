import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { route } from '@/lib/http';
import { storeZip } from '@/lib/store-zip';

/** A böngésző-bővítmény letöltése ZIP-ben (a repó extension/meta-eladasok mappája; titok nincs benne). Csak admin. */
export const GET = route(async () => {
  const dir = path.join(process.cwd(), 'extension', 'meta-eladasok');
  const names = (await readdir(dir)).filter((n) => /\.(json|js)$/.test(n)).sort();
  const zip = storeZip(await Promise.all(names.map(async (n) => ({ name: `arctavia-meta-eladasok/${n}`, data: await readFile(path.join(dir, n)) }))));
  return new Response(new Uint8Array(zip), { headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="arctavia-meta-eladasok.zip"', 'cache-control': 'no-store' } });
}, { admin: true });
