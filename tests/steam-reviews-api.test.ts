import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMarketFetchForTests, setMarketGapForTests, steamData, steamReviewPage, steamReviewsUrl } from '@/lib/market/sources';

/** A Steam értékelés-API új címe (IUserReviewsService/GetAppReviews): a régi /appreviews 302-vel a főoldalra irányít. A minták az élő válasz alakját követik (2026-12-23). */
let urls: string[] = [];
let reply: unknown = {};
beforeEach(() => {
  urls = [];
  setMarketGapForTests(0);
  setMarketFetchForTests((async (u: string) => {
    urls.push(u);
    if (u.includes('/api/appdetails')) return new Response(JSON.stringify({ 77: { success: true, data: { name: 'Minta VR', is_free: false, release_date: { date: '1 Mar, 2025', coming_soon: false }, categories: [], genres: [] } } }));
    if (u.includes('/IUserReviewsService/GetAppReviews/v1/')) return new Response(JSON.stringify({ response: reply }));
    return new Response('', { status: 302, headers: { location: 'https://store.steampowered.com/' } });
  }) as unknown as typeof fetch);
});
afterEach(() => { setMarketFetchForTests(null); setMarketGapForTests(400); });
const inputOf = (u: string) => JSON.parse(new URL(u).searchParams.get('input_json')!);

describe('Steam értékelés-API (új cím)', () => {
  it('minden nyelv, minden vásárlástípus; a régi címet nem hívja', async () => {
    reply = { query_summary: { num_reviews: 1, review_score_desc: 'Mostly Positive', total_positive: 283, total_negative: 84, total_reviews: 367 }, reviews: [], cursor: '*' };
    const { data } = await steamData(77, null);
    expect(data!.reviews).toMatchObject({ total: 367, positive: 283, negative: 84, pct: 77.1, desc: 'Mostly Positive' });
    const u = urls.find((x) => x.includes('GetAppReviews'))!;
    expect(inputOf(u)).toMatchObject({ appid: 77, languages: ['all'], purchase_type: 1, filter: 0, review_type: 0 });
    expect(urls.some((x) => x.includes('/appreviews/'))).toBe(false);
  });
  it('0 értékelés = 0 (tény), üres válasz = nem tudjuk (null) – nem keverjük össze', async () => {
    reply = { query_summary: { num_reviews: 0, total_positive: 0, total_negative: 0, total_reviews: 0 }, reviews: [], cursor: '*' };
    expect((await steamData(77, null)).data!.reviews).toMatchObject({ total: 0, pct: null });
    reply = {};
    expect((await steamData(77, null)).data!.reviews).toBeNull();
  });
  it('a szűrő, a fajta és a darabszám a Steam számkódjaival megy; a negatív minta is olvasható', async () => {
    expect(inputOf(steamReviewsUrl(5, { filter: 'recent', reviewType: 'negative', num: 500, cursor: 'A+/=' }))).toEqual({ appid: 5, languages: ['all'], purchase_type: 1, filter: 1, review_type: 2, num_per_page: 100, cursor: 'A+/=' });
    reply = { query_summary: { num_reviews: 1 }, reviews: [{ recommendationid: '1', language: 'english', review: 'Too short.', timestamp_created: 1797185273, voted_up: false, votes_up: 3, author: { playtime_at_review: 60 } }] };
    const p = await steamReviewPage(5, { filter: 'all', reviewType: 'negative', num: 10 });
    expect(p).toHaveLength(1);
  });
});
