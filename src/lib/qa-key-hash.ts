import { createHmac } from 'node:crypto';
/** A tesztkulcs HMAC-ja (ismétlődés-szűréshez, hibás kulcs felismeréséhez) – a kulcs nem fejthető vissza belőle. */
export const keyHash = (key: string) => createHmac('sha256', `${process.env.SESSION_SECRET ?? ''}:qa-key-hash`).update(key).digest('hex');
