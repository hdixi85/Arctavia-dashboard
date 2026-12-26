import { refreshAiMode } from './ai';

/**
 * Az „AI-feldolgozásra vár” állapot rövid magyarázata a központi állapotsorhoz (V1.8 5.6.4) – a mód szerint:
 * külső mód: a chat írja meg; API mód: automatikus újrapróbálás; demó: nincs AI.
 */
export async function aiPendingNote(): Promise<string> {
  const provider = (process.env.AI_PROVIDER ?? 'demo').toLowerCase();
  if (provider !== 'anthropic') return 'AI nélkül (demó) nem készül el magától – írhatsz kézi választ.';
  return (await refreshAiMode()) === 'kulso'
    ? 'a választ a Claude írja meg a levél alapján a következő futásakor (hétköznap 2 óránként, hétvégén naponta egyszer, 9:40-kor), vagy pár perc alatt, ha a Ma oldalon megnyomod a „Frissítés most” gombot.'
    : 'automatikus újrapróbálás.';
}
