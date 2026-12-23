import type { InstantResult } from '@/lib/qa-instant';

const KEY: Record<InstantResult['key'], string> = { kiadva: 'A kulcsot megkapta.', adminra_var: 'A kulcs kiadása az Adminra vár.', nincs: 'Kulcs nincs kiadva – ha kell, tölts fel egyet a kulcstárba, és add ki a feladat oldalán.' };
const SLACK: Record<InstantResult['slack'], string> = { kiment: 'A Slack-csatornába kiment, a kérdésekkel együtt.', sorban: 'A Slack-üzenet sorban áll, hamarosan kimegy.', probauzem: 'Slack: próbaüzem – a csatornába nem ment ki semmi.',
  hiba: 'A Slack-üzenet nem ment ki – az okát a feladat oldalán látod.', nincs: 'Slack nincs beállítva.' };
/** A kiosztás utáni visszajelzés: mi történt a kulccsal és a Slack-üzenettel. */
export const instantText = (r?: InstantResult) => (r ? ` ${SLACK[r.slack]} ${KEY[r.key]}` : '');
