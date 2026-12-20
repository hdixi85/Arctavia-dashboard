-- Kezdő levélsablonok creator-megkereséshez (V1.8 11. sablonkönyvtár + 19.; Dani 2026-12-19: „írd meg a kezdő sablonokat”).
-- Csak olyan mezőt használnak, amit az app mindig ki tud tölteni: {nev}, {jatek}, {alairas}; az embargós sablon {embargo}-t (az embargós megkeresés időpont nélkül el sem készül).
-- Márkanév nincs a szövegben (az aláírás adja: Arctavia vagy XREAL Games). Ár / díj / garancia nincs; pozitív értékelést nem kér; fizetettnél hirdetésjelölés.
-- A sablonok a felületen szerkeszthetők, törölhetők (verziózottan). Csak akkor kerül be, ha még nincs ilyen nevű sablon.
WITH t(name, goal, subject, body) AS (VALUES
  ('Kezdő – Bemutatkozás', 'bemutatkozas', '{jatek} – for {nev}',
   $b$Hi {nev},

We're working on {jatek}, a VR game we think could be a good fit for your content.

Would you be interested in taking a look? If so, we can share more details and access to the game, and talk about a format that works for you.

{alairas}$b$),
  ('Kezdő – Preview (megjelenés előtt)', 'preview', 'Early look at {jatek}',
   $b$Hi {nev},

{jatek} is getting closer to release, and we'd like to offer you an early look before launch. If you're interested, we can share a preview build or key and the main details about the game.

There's no obligation to cover it – we'd simply like to hear what you think.

{alairas}$b$),
  ('Kezdő – Embargós anyag', 'embargo', '{jatek} – embargoed material',
   $b$Hi {nev},

We'd like to share some material about {jatek} with you ahead of the public announcement. This material is under embargo until {embargo} – please don't publish anything about it before then.

Let us know if you're interested, and we'll send it over.

{alairas}$b$),
  ('Kezdő – Tesztkulcs (review key)', 'tesztkulcs', 'Review key for {jatek}',
   $b$Hi {nev},

We'd be happy to send you a key for {jatek} so you can try the game. Just let us know which platform you play on.

Feel free to cover it however you like – we're interested in your honest opinion.

{alairas}$b$),
  ('Kezdő – Launch coverage', 'launch', '{jatek} – launch coverage',
   $b$Hi {nev},

We're getting ready for the launch of {jatek} and would love to have you cover it. If you're interested, we can provide access to the game and any assets you might need.

{alairas}$b$),
  ('Kezdő – Fizetett együttműködés', 'fizetett', '{jatek} – paid collaboration',
   $b$Hi {nev},

We're working on {jatek} and would like to explore a paid collaboration with you. Could you share your media kit and your usual rates for the formats you create?

Please note that any paid content would need to be clearly disclosed as sponsored on your platform.

{alairas}$b$),
  ('Kezdő – Utánkövetés', 'utankovetes', 'Following up – {jatek}',
   $b$Hi {nev},

Just following up on my previous message about {jatek}. If this isn't relevant right now, no problem – let us know and we won't keep following up.

{alairas}$b$),
  ('Kezdő – Frissítés / DLC', 'frissites', 'New content for {jatek}',
   $b$Hi {nev},

There's new content for {jatek} that we think your audience might enjoy. If you'd like to take a look, we can send you access and the details of what's new.

{alairas}$b$),
  ('Kezdő – Köszönet', 'koszonet', 'Thank you – {jatek}',
   $b$Hi {nev},

Thank you for covering {jatek} – we really appreciate the time you put into it.

If you'd like to hear about future updates, just let us know.

{alairas}$b$)
), ins AS (
  INSERT INTO outreach_templates (name, goal, language, subject, body)
  SELECT t.name, t.goal, 'en', t.subject, t.body FROM t
  WHERE NOT EXISTS (SELECT 1 FROM outreach_templates o WHERE o.name = t.name AND o.deleted_at IS NULL)
  RETURNING id, name, goal, language, subject, body
)
INSERT INTO outreach_template_versions (template_id, version, name, goal, language, subject, body)
SELECT id, 1, name, goal, language, subject, body FROM ins;
