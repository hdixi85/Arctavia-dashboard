/** Slack-outbox feliratok (kliensen és szerveren is). */
export const OUTBOX_KIND: Record<string, string> = { qa_main: 'Főüzenet', qa_thread_intro: 'Thread: a kérdések + „Értékelés kitöltése”', qa_status: 'Státusz frissítése', qa_confirmation: 'Visszaigazolás',
  qa_reminder: 'Emlékeztető', qa_note_ack: 'Válasz a tesztelőnek (mi van meg, mi hiányzik)', test: 'Próbaüzenet' };
export const OUTBOX_STATUS: Record<string, string> = { pending: 'sorban', sending: 'küldés alatt', sent: 'kiment', failed: 'hiba', dry_run: 'próba – nem ment ki', skipped: 'kihagyva',
  unknown: 'bizonytalan – nézd meg Slackben, mielőtt újraküldöd' };
export const RESENDABLE = ['failed', 'dry_run', 'unknown', 'skipped'];
