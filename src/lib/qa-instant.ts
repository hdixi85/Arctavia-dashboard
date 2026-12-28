import { q, q1 } from './db';
import { ConflictError } from './errors';
import { isAdmin, isQaManager, type Who } from './permissions';
import { approveKeyRelease, attachKey } from './qa';
import { pickKey, sourceStillFits } from './qa-key-auto';
import { enqueue, processOutbox } from './slack/outbox';
import { budapestDay } from './time';

/**
 * Azonnali kiküldés kézi kiosztáskor (Dani 2026-12-23: „keruljon a slack csatornaba instant a kerdesekkel”).
 *  - A főüzenet és a threadben a 17 kérdés a kiosztás pillanatában kimegy (nem vár a kulcskiadásra vagy a worker következő körére).
 *  - Ha Admin oszt ki, és van a játékhoz megfelelő szabad kulcs, a kiosztás egyben a kiadás jóváhagyása is. Csapattagnál a kulcs továbbra is
 *    az Admin jóváhagyására (vagy a 12 órás automatikára) vár – addig a gomb helyén ez áll, utána az üzenet magától frissül.
 *  - A nyers kulcs továbbra sem kerül a csatornába: a kijelölt tesztelő a „Kulcs / build lekérése” gombbal kéri le, csak ő látja.
 */
export type InstantResult = { key: 'kiadva' | 'adminra_var' | 'nincs'; slack: 'kiment' | 'sorban' | 'folyamatban' | 'probauzem' | 'hiba' | 'nincs' };

export async function sendInstantly(assignmentId: string, by: Who & { id: string }): Promise<InstantResult> {
  if (!isQaManager(by)) throw new ConflictError('FORBIDDEN', 'Ehhez Admin vagy Csapattag jogosultság kell.');
  const key = await giveKey(assignmentId, by);
  await enqueue('qa_main', assignmentId, `qa_main:${assignmentId}`, by.id);   // ha a kulcskiadás már sorba tette, nem lesz második
  const main = () => q1<{ status: string }>(`SELECT status FROM slack_outbox WHERE kind = 'qa_main' AND assignment_id = $1`, [assignmentId]);
  if (!(await main())) return { key, slack: 'nincs' };
  // 1. kör: főüzenet, 2. kör: a kérdések a threadben. Hiba esetén a worker próbálja tovább – a kiosztás ettől érvényes marad.
  for (let i = 0; i < 2; i++) await processOutbox().catch(() => undefined);
  const st = (await main())!.status;
  return { key, slack: st === 'sent' ? 'kiment' : st === 'dry_run' ? 'probauzem' : st === 'pending' ? 'sorban' : st === 'sending' ? 'folyamatban' : 'hiba' };
}

async function giveKey(assignmentId: string, by: Who & { id: string }): Promise<InstantResult['key']> {
  const a = await q1<{ game_id: string; platform: string; key_id: string | null; key_approved_at: Date | null }>(`SELECT game_id, platform, key_id, key_approved_at FROM qa_assignments WHERE id = $1`, [assignmentId]);
  if (!a) throw new ConflictError('NOT_FOUND', 'Nincs ilyen feladat.');
  if (a.key_approved_at) return 'kiadva';
  const free = await q<{ id: string; platform: string }>(`SELECT id, platform FROM game_keys WHERE game_id = $1 AND status = 'szabad' AND (expires_on IS NULL OR expires_on >= $2::date)
    ORDER BY expires_on NULLS LAST, created_at`, [a.game_id, budapestDay(new Date())]);
  const id = a.key_id ?? pickKey(free, a.platform)?.id;
  if (!id || !(await sourceStillFits(id))) return 'nincs';
  if (!isAdmin(by)) return 'adminra_var';
  try {
    if (!a.key_id) await attachKey(assignmentId, id, by);
    await approveKeyRelease(assignmentId, by);
    return 'kiadva';
  } catch (e) {
    if (e instanceof ConflictError) return 'nincs';   // pl. közben más kapta meg a kulcsot – a feladat oldalán pótolható
    throw e;
  }
}
