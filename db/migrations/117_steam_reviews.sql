-- 2026-12-23 (javítás): a Steam kivezette a régi értékelés-címet (store.steampowered.com/appreviews), ezért a hasonló játékok gyorsítótárába értékelésszám nélküli
-- (üres) sorok kerültek. Ezeket töröljük, hogy az új címről (IUserReviewsService/GetAppReviews) azonnal újra lekérjük – ne a 7 napos lejáratkor.
DELETE FROM ps_store_cache WHERE store = 'steam' AND (data IS NULL OR data->>'reviews' IS NULL);
