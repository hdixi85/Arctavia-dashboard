// .env betöltése a parancssori szkriptekhez (Next.js ezt magától teszi a szerverben).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
const f = path.join(__dirname, '..', '.env');
if (existsSync(f)) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
