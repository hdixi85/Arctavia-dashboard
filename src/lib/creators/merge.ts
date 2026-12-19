import { audit } from '../audit';
import { q, q1, tx } from '../db';
import { ConflictError } from '../errors';

/**
 * Creator kézi összevonása (V1.8 11.: „Azonos személy több csatornája közös creator_id, csatornaspecifikus azonosítókkal; kézi merge lehetőség”).
 * A `dropId` creator csatornái, kontaktjai, megkeresései, piszkozatai és kérései a `keepId`-hez kerülnek; a `dropId` rejtve marad
 * (deleted_at + merged_into). Biztonság: ha bármelyik tiltott / leiratkozott, a megtartott is az marad (a tiltás soha nem vész el).
 * Levelet nem küld, senkit nem keres meg. Nem vonható vissza – ezért indok kell, és csak Admin / Csapattag indíthatja (az API ellenőrzi).
 */
type Row = { id: string; name: string; country: string; languages: string[]; focus: string[]; business_email: string | null; email_source: string | null;
  notes: string; blocked: boolean; blocked_reason: string; deleted_at: string | null };

export function mergedFields(keep: Row, drop: Row) {
  const uniq = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const blocked = keep.blocked || drop.blocked;
  const notes = [keep.notes.trim(), drop.notes.trim() ? `[${drop.name}] ${drop.notes.trim()}` : ''].filter(Boolean).join('\n');
  return {
    country: keep.country || drop.country,
    languages: uniq(keep.languages, drop.languages),
    focus: uniq(keep.focus, drop.focus),
    business_email: keep.business_email ?? drop.business_email,
    email_source: keep.business_email ? keep.email_source : drop.email_source,
    notes: notes.slice(0, 4000),
    blocked,
    blocked_reason: !blocked ? '' : (keep.blocked ? keep.blocked_reason : drop.blocked_reason) || 'összevonáskor átvett tiltás',
  };
}

export async function mergeCreators(keepId: string, dropId: string, reason: string, userId: string) {
  if (keepId === dropId) throw new ConflictError('SAME', 'Ugyanazt a creatort nem lehet önmagával összevonni.');
  const why = reason.trim();
  if (why.length < 3) throw new ConflictError('REASON', 'Írd be röviden, miért ugyanaz a két creator.');
  return tx(async (c) => {
    const rows = (await c.query<Row>(`SELECT id, name, country, languages, focus, business_email, email_source, notes, blocked, blocked_reason, deleted_at
      FROM creators WHERE id = ANY($1) FOR UPDATE`, [[keepId, dropId]])).rows;
    const keep = rows.find((r) => r.id === keepId), drop = rows.find((r) => r.id === dropId);
    if (!keep || !drop || keep.deleted_at || drop.deleted_at) throw new ConflictError('GONE', 'Az egyik creator már nem létezik (vagy már össze lett vonva).');
    const f = mergedFields(keep, drop);
    // kontaktok: az azonos (fajta + érték) dupla kimarad, a többi átkerül
    await c.query(`DELETE FROM creator_contacts d WHERE d.creator_id = $2 AND EXISTS (SELECT 1 FROM creator_contacts k
      WHERE k.creator_id = $1 AND k.kind = d.kind AND lower(k.value) = lower(d.value))`, [keepId, dropId]);
    // nyitott Claude-kérés ugyanarra a játékra: a megszűnőé kimarad (különben két levél készülne ugyanannak a személynek)
    const skipped = (await c.query(`UPDATE outreach_requests d SET status = 'kihagyva', done_at = now(), note = 'Összevonáskor kihagyva: ugyanerre a játékra már van nyitott kérés.'
      WHERE d.creator_id = $2 AND d.status = 'chatre_var' AND EXISTS (SELECT 1 FROM outreach_requests k WHERE k.creator_id = $1 AND k.game_id = d.game_id AND k.status = 'chatre_var')`,
      [keepId, dropId])).rowCount ?? 0;
    const moved: Record<string, number> = {};
    for (const t of ['creator_channels', 'creator_contacts', 'creator_outreach', 'outreach_drafts', 'outreach_requests', 'influencer_results', 'creator_deals']) {
      moved[t] = (await c.query(`UPDATE ${t} SET creator_id = $1 WHERE creator_id = $2`, [keepId, dropId])).rowCount ?? 0;
    }
    await c.query(`UPDATE creators SET country = $2, languages = $3, focus = $4, business_email = $5, email_source = $6, notes = $7, blocked = $8, blocked_reason = $9,
      updated_at = now() WHERE id = $1`, [keepId, f.country, f.languages, f.focus, f.business_email, f.email_source, f.notes, f.blocked, f.blocked_reason]);
    await c.query(`UPDATE creators SET deleted_at = now(), merged_into = $1, updated_at = now() WHERE id = $2`, [keepId, dropId]);
    // a régebbi összevonások is a megtartottra mutassanak
    await c.query(`UPDATE creators SET merged_into = $1 WHERE merged_into = $2`, [keepId, dropId]);
    await audit({ userId, action: 'creator_merged', entityType: 'creator', entityId: keepId,
      details: { dropId, dropName: drop.name, keepName: keep.name, reason: why.slice(0, 300), moved, skippedRequests: skipped, blockedKept: f.blocked } }, c);
    return { ok: true as const, keepId, moved, skippedRequests: skipped, blocked: f.blocked };
  });
}

/** Lehetséges duplikátumok egy creatorhoz: azonos normalizált név vagy azonos üzleti e-mail (csak jelzés – összevonni ember dönt). */
export async function possibleDuplicates(id: string) {
  return q<{ id: string; name: string; reason: 'nev' | 'email' }>(`SELECT o.id, o.name, CASE WHEN o.norm_name = c.norm_name THEN 'nev' ELSE 'email' END AS reason
    FROM creators c JOIN creators o ON o.id <> c.id AND o.deleted_at IS NULL
      AND (o.norm_name = c.norm_name OR (c.business_email IS NOT NULL AND lower(o.business_email) = lower(c.business_email)))
    WHERE c.id = $1 ORDER BY o.name LIMIT 10`, [id]);
}

/** Választható creatorok az összevonáshoz (név szerint). */
export async function mergeCandidates(id: string) {
  return q<{ id: string; name: string }>(`SELECT id, name FROM creators WHERE deleted_at IS NULL AND id <> $1 ORDER BY lower(name) LIMIT 500`, [id]);
}

/** Ha egy összevont creator régi linkjét nyitják meg: hova mutat most. */
export async function mergedTarget(id: string) {
  return (await q1<{ merged_into: string | null }>(`SELECT merged_into FROM creators WHERE id = $1 AND deleted_at IS NOT NULL`, [id]))?.merged_into ?? null;
}
