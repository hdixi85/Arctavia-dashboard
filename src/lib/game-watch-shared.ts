/** Játékfigyelő – a felülettel közös, tiszta rész (adatbázis nélkül). */
export type Tone = 'pozitiv' | 'negativ' | 'vegyes' | 'semleges';
export const TONE_LABEL: Record<Tone, string> = { pozitiv: 'dicséret', negativ: 'panasz', vegyes: 'vegyes', semleges: 'semleges' };
export const THEMES: Record<string, string> = {
  jatekmenet: 'játékmenet', iranyitas: 'irányítás', vr_komfort: 'VR-komfort', grafika: 'grafika', teljesitmeny: 'teljesítmény', stabilitas: 'stabilitás, hibák', multiplayer: 'többjátékos mód',
  matchmaking: 'meccskeresés', palyak: 'pályák', tartalom: 'tartalom', progresszio: 'fejlődés', ujrajatszhatosag: 'újrajátszhatóság', ar_ertek: 'ár / érték', monetizacio: 'játékon belüli vásárlás',
  frissitesek: 'frissítések', support: 'ügyfélszolgálat', bejelentes: 'bejelentés, hír', video: 'videó', egyeb: 'egyéb',
};
