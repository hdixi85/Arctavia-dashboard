import { setMarketFetchForTests as set } from '@/lib/market/sources';

/**
 * A Steam értékelés-API tesztváltozata: a tesztek mintája a rövid `/appreviews/<appid>?…` alakot figyeli, az app viszont a mostani
 * IUserReviewsService/GetAppReviews címet hívja – itt fordítjuk át a kérést (szűrő, fajta, darabszám, cursor) és a választ.
 */
export function setMarketFetchForTests(f: typeof fetch | null) {
  if (!f) { set(null); return; }
  set((async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (!u.pathname.includes('/IUserReviewsService/GetAppReviews/')) return f(url, init);
    const i = JSON.parse(u.searchParams.get('input_json')!) as { appid: number; languages: string[]; purchase_type: number; filter: number; review_type: number; num_per_page: number; cursor?: string };
    if (i.languages[0] !== 'all' || i.purchase_type !== 1) throw new Error('Minden nyelv és minden vásárlástípus kell.');
    const q = new URLSearchParams({ json: '1', filter: ['all', 'recent', 'updated'][i.filter], language: 'all', purchase_type: 'all', review_type: ['all', 'positive', 'negative'][i.review_type],
      num_per_page: String(i.num_per_page), ...(i.cursor ? { cursor: i.cursor } : {}) });
    const r = await f(`https://store.steampowered.com/appreviews/${i.appid}?${q}`, init);
    if (!r.ok) return r;
    const { success, ...body } = await r.json() as { success?: number };
    return new Response(JSON.stringify({ response: success === 1 ? body : {} }));
  }) as typeof fetch);
}
