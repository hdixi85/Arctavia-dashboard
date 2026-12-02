/**
 * Creator Network – tiszta számítások (nincs I/O): videómérés formátumonként, kampány-fit pontszám.
 * Mérés: az utolsó 90 napból legfeljebb 20, legalább 7 napja megjelent, összevethető (azonos platform + formátum) videó.
 * Átlag = egyszerű számtani átlag, medián = a tipikus videó. Hiányzó nézettség nem nulla: kimarad a mintából.
 */
export type Video = { id: string; format: string; publishedAt: Date | null; views: number | null; title?: string };
export type FormatStats = { format: string; sampleN: number; avg: number | null; median: number | null; from: Date | null; to: Date | null;
  flags: { insufficient: boolean; outliers: string[]; tooFresh: number; noViews: number; olderOrOver: number } };

export const WINDOW_DAYS = 90, MIN_AGE_DAYS = 7, MAX_SAMPLE = 20, MIN_SAMPLE = 5;
export const FORMAT_LABEL: Record<string, string> = { short: 'Shorts / rövid', long: 'Hosszú videó', live: 'Live / VOD', reel: 'Reels', tiktok: 'TikTok-videó', egyeb: 'Egyéb' };
export const PLATFORM_LABEL: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', twitch: 'Twitch', egyeb: 'Egyéb' };

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function measure(videos: Video[], now = new Date()): FormatStats[] {
  const out: FormatStats[] = [];
  const formats = [...new Set(videos.map((v) => v.format))];
  for (const f of formats) {
    const all = videos.filter((v) => v.format === f && v.publishedAt).sort((a, b) => b.publishedAt!.getTime() - a.publishedAt!.getTime());
    const age = (v: Video) => (now.getTime() - v.publishedAt!.getTime()) / 86400_000;
    const tooFresh = all.filter((v) => age(v) < MIN_AGE_DAYS).length;
    const inWindow = all.filter((v) => age(v) >= MIN_AGE_DAYS && age(v) <= WINDOW_DAYS);
    const noViews = inWindow.filter((v) => v.views === null).length;
    const sample = inWindow.filter((v) => v.views !== null).slice(0, MAX_SAMPLE);
    const views = sample.map((v) => v.views!);
    const avg = views.length ? views.reduce((a, b) => a + b, 0) / views.length : null;
    const med = median(views);
    // kiugró: a medián háromszorosánál több, és legalább 4 elemű a minta
    const outliers = med !== null && views.length >= 4 ? sample.filter((v) => v.views! > 3 * Math.max(med, 1)).map((v) => v.id) : [];
    out.push({ format: f, sampleN: sample.length, avg: avg === null ? null : Math.round(avg), median: med === null ? null : Math.round(med),
      from: sample.length ? sample[sample.length - 1].publishedAt : null, to: sample.length ? sample[0].publishedAt : null,
      flags: { insufficient: sample.length < MIN_SAMPLE, outliers, tooFresh, noViews, olderOrOver: all.length - tooFresh - inWindow.length + Math.max(0, inWindow.length - noViews - MAX_SAMPLE) } });
  }
  return out;
}

/**
 * Kampány-fit (0–100), dokumentált képlet:
 *  platform- és műfajilleszkedés 40 · releváns videók friss nézettsége 35 · követőszám 15 · friss aktivitás és nyelvi egyezés 10.
 *  Normalizálás csak azonos platformon és formátumon belül: log10(érték) / log10(a lista legnagyobb értéke) – így egy aktív
 *  szakcsatorna (pl. 15 ezres Quest-csatorna) megelőzhet egy nagyobb általános csatornát (50 ezres), de a nyers
 *  feliratkozói rendezést ez nem írja felül. Hiányzó adat nem nulla: kimarad, és csökken az adatbiztonság.
 */
export type Profile = 'vr' | 'pc' | 'mobil' | 'egyeb';
export const PROFILE_LABEL: Record<Profile, string> = { vr: 'VR / Quest', pc: 'PC', mobil: 'Mobil', egyeb: 'Egyéb' };
const PROFILE_TERMS: Record<Profile, RegExp> = {
  vr: /\b(vr|quest|oculus|meta quest|pcvr|steamvr|psvr|virtual reality)\b/i,
  pc: /\b(pc|steam|indie|strategy|simulation|shooter|fps)\b/i,
  mobil: /\b(mobile|mobil|android|ios|iphone)\b/i,
  egyeb: /\b(gaming|games|gameplay)\b/i,
};
/** Általános gaming csatorna részpontja profilonként (VR-listán egy általános csatorna kevésbé illeszkedik). */
const GENERAL_FIT: Record<Profile, number> = { vr: 0.25, pc: 0.5, mobil: 0.3, egyeb: 0.6 };

export type FitInput = { id: string; focus: string[]; titles: string[]; languages: string[]; platform: string; format: string | null;
  followers: number | null; medianViews: number | null; lastVideoAt: Date | null };
export type FitResult = { id: string; score: number | null; confidence: 'magas' | 'kozepes' | 'alacsony'; parts: { key: string; label: string; weight: number; value: number | null }[]; why: string };

export function fitScores(list: FitInput[], o: { profile: Profile; gameGenre?: string; gameName?: string; language?: string; now?: Date }): FitResult[] {
  const now = o.now ?? new Date();
  const maxBy = (key: 'followers' | 'medianViews', it: FitInput) => Math.max(1, ...list.filter((x) => x.platform === it.platform && (key === 'followers' || x.format === it.format)).map((x) => x[key] ?? 0));
  const lr = (v: number | null, max: number) => (v === null ? null : v <= 0 ? 0 : Math.min(1, Math.log10(v + 1) / Math.log10(max + 1)));
  const genreTokens = (o.gameGenre ?? '').toLowerCase().split(/[^a-z0-9áéíóöőúüű]+/).filter((t) => t.length >= 3);
  return list.map((it) => {
    const text = `${it.focus.join(' ')} ${it.titles.join(' ')}`;
    const prof = PROFILE_TERMS[o.profile].test(text) ? 1 : PROFILE_TERMS.egyeb.test(text) || it.focus.length ? GENERAL_FIT[o.profile] : null;
    const genre = genreTokens.length ? (genreTokens.some((t) => text.toLowerCase().includes(t)) || (o.gameName && text.toLowerCase().includes(o.gameName.toLowerCase())) ? 1 : 0.4) : null;
    const platformGenre = prof === null && genre === null ? null : prof === null ? genre : genre === null ? prof : 0.7 * prof + 0.3 * genre;
    const views = lr(it.medianViews, maxBy('medianViews', it));
    const followers = lr(it.followers, maxBy('followers', it));
    const days = it.lastVideoAt ? (now.getTime() - it.lastVideoAt.getTime()) / 86400_000 : null;
    const active = days === null ? null : days <= 30 ? 1 : days <= 90 ? 0.5 : 0;
    const lang = o.language ? (it.languages.length ? (it.languages.map((l) => l.toLowerCase()).includes(o.language.toLowerCase()) ? 1 : 0) : null) : null;
    const actLang = active === null && lang === null ? null : active === null ? lang : lang === null ? active : 0.6 * active + 0.4 * lang;
    const parts = [
      { key: 'illeszkedes', label: 'Platform- és műfajilleszkedés', weight: 40, value: platformGenre },
      { key: 'nezettseg', label: 'Releváns videók friss nézettsége (medián)', weight: 35, value: views },
      { key: 'kovetok', label: 'Követőszám', weight: 15, value: followers },
      { key: 'aktivitas', label: 'Friss aktivitás és nyelv', weight: 10, value: actLang },
    ];
    const have = parts.filter((p) => p.value !== null);
    const cov = have.reduce((a, p) => a + p.weight, 0);
    const score = have.length ? Math.round(have.reduce((a, p) => a + p.weight * p.value!, 0) / cov * 100) : null;
    const confidence = cov >= 90 ? 'magas' : cov >= 50 ? 'kozepes' : 'alacsony';
    const why = [prof === 1 ? `${PROFILE_LABEL[o.profile]}-témájú csatorna` : prof !== null ? 'általános gaming csatorna' : 'a csatorna témája ismeretlen',
      genre === 1 ? 'a játék műfaja / neve szerepel a videóiban' : null,
      it.medianViews === null ? 'nincs nézettségi minta' : null, days !== null && days > 90 ? '90 napja nincs új videó' : null,
      cov < 100 ? `adatlefedettség ${cov}%` : null].filter(Boolean).join(', ');
    return { id: it.id, score, confidence, parts, why };
  });
}

export function normHandleUrl(platform: string, url: string): string {
  try {
    const u = new URL(url.trim());
    u.hostname = u.hostname.replace(/^(www|m)\./, '').toLowerCase(); u.hash = ''; u.search = '';
    return `${platform}:${u.hostname}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch { return `${platform}:${url.trim().toLowerCase()}`; }
}
export function platformOf(url: string): 'youtube' | 'tiktok' | 'instagram' | 'twitch' | 'egyeb' {
  return /youtube\.com|youtu\.be/i.test(url) ? 'youtube' : /tiktok\.com/i.test(url) ? 'tiktok' : /instagram\.com/i.test(url) ? 'instagram' : /twitch\.tv/i.test(url) ? 'twitch' : 'egyeb';
}
