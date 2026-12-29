-- „Mit válaszolnánk” / „AI javaslat” (Dani 2026-12-29): a tervezet mellé eddig a bejövő levél összefoglalója került. A még el nem küldött tervezeteknél a saját levelünk eleje jöjjön;
-- az újaknál a Claude külön mezőben írja meg, mit válaszolunk (replySummary).
UPDATE drafts d SET summary = CASE WHEN length(x.t) > 260 THEN regexp_replace(left(x.t, 260), '\s+\S*$', '') || '…' ELSE x.t END
  FROM (SELECT id, btrim(regexp_replace(regexp_replace(regexp_replace(replace(body, chr(13), ''),
      '^\s*(hi|hello|hey|dear|good morning|good afternoon|good evening|szia|sziasztok|kedves|tisztelt|üdv)\y[^\n]{0,60}\n+', '', 'i'),
      '\n\s*(best regards|best wishes|best|kind regards|regards|sincerely|cheers|üdvözlettel|üdv)[,!.]?\s*\n.*$', '', 'i'), '\s+', ' ', 'g')) AS t FROM drafts) x
 WHERE x.id = d.id AND d.status = 'aktiv' AND x.t <> ''
   AND EXISTS (SELECT 1 FROM briefing_items b WHERE b.thread_id = d.thread_id AND length(d.summary) > 0 AND left(b.data->>'summary', 300) = d.summary);
