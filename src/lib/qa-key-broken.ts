import { firstName } from './ai/demo-ai';
import { audit } from './audit';
import { q, q1, tx } from './db';
import { draftTags } from './draft-tags';
import { isTeamAddress, normEmail } from './email';
import { ConflictError } from './errors';
import { defaultRecipients, type MessageRow } from './inbox';
import { lastRealMessage } from './internal-out';
import { optedOutAmong } from './optout';
import type { Who } from './permissions';
import { notifyManagers, PLATFORMS, type AssignmentRow, type KeyPlatform } from './qa';
import { autoKeySettings, executeDueKeys, pickKey, proposeKeys } from './qa-key-auto';
import { getSendConfig } from './settings';
import { enqueueStatus } from './slack/outbox';
import { budapestDay } from './time';

/**
 * „Nem működik a kulcs” (Dani 2026-12-27: a tesztelő képernyőképet küldött, hogy a bolt nem fogadja el a kódot). A kijelölt tesztelő jelzi az appban vagy Slackben:
 *  1. a kulcs félre van téve („hibas”): többet senki nem kapja meg, és a levelekből sem kerül be újra;
 *  2. ha van másik szabad kulcs, a feladat azt kapja meg: az első cserénél rögtön (a kiadást ehhez a tesztelőhöz egyszer már jóváhagyták), a továbbiaknál a szokásos
 *     12 órás javaslattal / admin jóváhagyásával. A kiadás minden feltétele (kapcsoló, vészleállítás, profil, napi határ) marad;
 *  3. ha nincs, megírjuk a fejlesztőnek az új kulcsot kérő levelet – ez CSAK tervezet: ember küldi el, magától soha nem megy ki.
 * A kulcs sem a levélbe, sem az értesítésbe, sem a naplóba nem kerül.
 */
export type BrokenOutcome = 'csere' | 'csere_var' | 'level' | 'nincs_level';
export const BROKEN_TEXT: Record<BrokenOutcome, string> = {
  csere: 'Köszönjük! A hibás kulcsot félretettük, és kaptál egy másikat – kérd le újra a kulcsot.',
  csere_var: 'Köszönjük! A hibás kulcsot félretettük. Van másik, szólunk, amint megkapod.',
  level: 'Köszönjük! A hibás kulcsot félretettük, és új kulcsot kérünk a fejlesztőtől. Szólunk, amint megvan.',
  nincs_level: 'Köszönjük! A hibás kulcsot félretettük, és szóltunk a csapatnak, hogy szerezzen másikat.',
};

export function keyRequestLetter(d: { gameName: string; platform: string; name: string }): string {
  const plat = d.platform === 'egyeb' ? '' : `${PLATFORMS[d.platform as KeyPlatform] ?? ''} `;
  return `${d.name ? `Hi ${d.name},` : 'Hi,'}\n\nThank you again for the ${plat}key for ${d.gameName}. When our tester tried to redeem it, the store said it was not a valid code. `
    + 'Could you please check it on your side and send us a new key?\n\nBest regards,\nThe Arctavia Team\narctavia.games';
}

export async function reportBrokenKey(assignmentId: string, keyId: string, u: Who & { id: string }, source: 'app' | 'slack' = 'app'): Promise<{ outcome: BrokenOutcome; text: string }> {
  const rep = await tx(async (c) => {
    const a = (await c.query<AssignmentRow>(`SELECT * FROM qa_assignments WHERE id = $1 FOR UPDATE`, [assignmentId])).rows[0];
    if (!a || a.tester_id !== u.id) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladatod.');
    if (a.status !== 'assigned' && a.status !== 'in_progress') throw new ConflictError('STATE', 'Ez a feladat már lezárult vagy be van küldve.');
    // a gomb ahhoz a kulcshoz tartozik, amelyet a tesztelő látott: régi üzenetből vagy dupla koppintással az új kulcs nem lehet „hibás”
    if (!a.key_id || a.key_id !== keyId || !a.key_approved_at) throw new ConflictError('STATE', 'Ezt a kulcsot már jelezted, vagy közben másikat kaptál – nézd meg a feladatot.');
    const k = (await c.query<{ platform: string; source_message_id: string | null }>(`UPDATE game_keys SET status = 'hibas', assignment_id = NULL
      WHERE id = $1 AND status IN ('kiadva', 'bevaltva') AND revealed_count > 0 RETURNING platform, source_message_id`, [keyId])).rows[0];
    if (!k) throw new ConflictError('STATE', 'Előbb nyisd meg a kulcsot, és próbáld beváltani.');
    await c.query(`UPDATE qa_assignments SET key_id = NULL, key_approved_at = NULL, key_approved_by = NULL, updated_at = now() WHERE id = $1`, [assignmentId]);
    const p = (await c.query<{ id: string }>(`INSERT INTO qa_key_problems (assignment_id, key_id, reported_by, source) VALUES ($1, $2, $3, $4) RETURNING id`, [assignmentId, keyId, u.id, source])).rows[0];
    await audit({ userId: u.id, action: 'qa_key_broken', entityType: 'qa_assignment', entityId: assignmentId, details: { keyId, source } }, c);
    return { id: p.id, gameId: a.game_id, device: a.platform, platform: k.platform, sourceMessage: k.source_message_id };
  });
  const names = (await q1<{ game: string; tester: string }>(`SELECT g.name AS game, t.name AS tester FROM qa_assignments a JOIN games g ON g.id = a.game_id JOIN users t ON t.id = a.tester_id WHERE a.id = $1`, [assignmentId]))!;
  await enqueueStatus(assignmentId, `kulcs_hiba:${rep.id}`);

  let outcome: BrokenOutcome, tell: string, url = `/teszteles/${assignmentId}`;
  const free = await q<{ id: string; platform: string }>(`SELECT id, platform FROM game_keys WHERE game_id = $1 AND status = 'szabad' AND (expires_on IS NULL OR expires_on >= $2::date)`, [rep.gameId, budapestDay(new Date())]);
  if (pickKey(free, rep.device || PLATFORMS[rep.platform as KeyPlatform] || '')) {
    if ((await autoKeySettings()).enabled) { await proposeKeys(1, assignmentId); await executeDueKeys(20, assignmentId); }
    const now = await q1<{ ok: boolean }>(`SELECT key_approved_at IS NOT NULL AS ok FROM qa_assignments WHERE id = $1`, [assignmentId]);
    outcome = now?.ok ? 'csere' : 'csere_var';
    tell = now?.ok ? 'A tesztelő másik kulcsot kapott a kulcstárból.' : 'Van másik szabad kulcs – hagyd jóvá a kiadását.';
  } else {
    const l = await writeKeyRequest(rep.id, { gameId: rep.gameId, gameName: names.game, platform: rep.platform, sourceMessage: rep.sourceMessage }).catch((e) => {
      console.error('[qa] az új kulcsot kérő levél nem készült el:', (e as Error).message);
      return { threadId: null };
    });
    outcome = l.threadId ? 'level' : 'nincs_level';
    tell = l.threadId ? 'Megírtuk a fejlesztőnek az új kulcsot kérő levelet – nézd át, és küldd el.' : 'Kérj új kulcsot a fejlesztőtől – a szöveget a feladatnál találod.';
    if (l.threadId) url = `/levelek/${l.threadId}`;
  }
  await notifyManagers('Nem működik egy tesztkulcs', `${names.game} – ${names.tester} jelezte. ${tell}`, url);
  return { outcome, text: BROKEN_TEXT[outcome] };
}

/** Az új kulcsot kérő levél tervezete a fejlesztő levelezésébe. Meglévő tervezetet nem ír felül; ha nem készíthető, a szöveg a feladatnál másolható. */
async function writeKeyRequest(problemId: string, d: { gameId: string; gameName: string; platform: string; sourceMessage: string | null }): Promise<{ threadId: string | null }> {
  const cfg = await getSendConfig();
  // a kulcsot küldő partner legfrissebb levelezése erről a játékról; ha a kulcs kézzel került be, a játék legfrissebb levelezése
  const t = await q1<{ id: string; subject: string }>(`SELECT t.id, t.subject FROM mail_threads t JOIN mail_messages li ON li.id = t.last_inbound_id
      LEFT JOIN mail_messages s ON s.id = $2
     WHERE t.game_id = $1 AND t.hidden_at IS NULL AND NOT t.internal AND t.category = 'normal' AND (s.id IS NULL OR lower(li.from_addr) = lower(s.from_addr) OR t.id = s.thread_id)
     ORDER BY t.last_message_at DESC LIMIT 1`, [d.gameId, d.sourceMessage]);
  const inbound = t ? await q1<MessageRow>(`SELECT m.* FROM mail_messages m JOIN mail_threads t ON t.last_inbound_id = m.id WHERE t.id = $1`, [t.id]) : null;
  const letter = keyRequestLetter({ gameName: d.gameName, platform: d.platform, name: inbound ? firstName(inbound.from_name) : '' });
  await q(`UPDATE qa_key_problems SET letter = $2 WHERE id = $1`, [problemId, letter]);
  if (!t || !inbound) return { threadId: null };
  const r = defaultRecipients(inbound, false, cfg.fromAddress);
  const to = r.to.filter((x) => normEmail(x) !== normEmail(cfg.fromAddress) && !isTeamAddress(x));
  if (!to.length || (await optedOutAmong(to)).length) return { threadId: null };
  const replyTo = await lastRealMessage(t.id, cfg.fromAddress);
  return tx(async (c) => {
    const cur = (await c.query<{ last_inbound_id: string }>(`SELECT last_inbound_id FROM mail_threads WHERE id = $1 FOR UPDATE`, [t.id])).rows[0];
    if (cur.last_inbound_id !== inbound.id || (await c.query(`SELECT 1 FROM drafts WHERE thread_id = $1 AND status = 'aktiv'`, [t.id])).rowCount) return { threadId: null };
    const subject = /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`;
    const dr = (await c.query<{ id: string }>(`INSERT INTO drafts (thread_id, reply_to_message_id, lang, summary, subject, body, to_addrs, cc_addrs, source, tags)
      VALUES ($1, $2, 'en', 'Új kulcsot kérünk, mert a kapott nem működik.', $3, $4, $5, '{}', 'kezi', $6) RETURNING id`, [t.id, replyTo ?? inbound.id, subject, letter, to, draftTags(letter)])).rows[0];
    await c.query(`INSERT INTO draft_versions (draft_id, version, body, to_addrs, cc_addrs, reply_all) VALUES ($1, 1, $2, $3, '{}', false)`, [dr.id, letter, to]);
    await c.query(`UPDATE mail_threads SET state = 'valaszra_var', state_overridden = false, snooze_until = NULL, no_reply_suggested = false, priority_reason = 'A tesztelőnél nem működött a kapott kulcs.',
        ai_proposal = jsonb_build_object('action', 'infot_ker', 'why', 'új kulcsot kérnék, mert a kapott nem működik', 'humanReason', 'A tesztelőnél nem működött a kapott kulcs.', 'messageId', last_inbound_id::text, 'at', now()),
        updated_at = now() WHERE id = $1`, [t.id]);
    await c.query(`UPDATE qa_key_problems SET thread_id = $2, draft_id = $3, inbound_message_id = $4 WHERE id = $1`, [problemId, t.id, dr.id, inbound.id]);
    await audit({ action: 'qa_key_request_draft', entityType: 'draft', entityId: dr.id, details: { threadId: t.id, problemId } }, c);
    return { threadId: t.id };
  });
}
