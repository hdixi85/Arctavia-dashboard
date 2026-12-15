-- 2026-12-15 (Dani: „a spam levelek leválogatása is fontos, hogy jól működjön”; „mehet a terv”).
-- 1) Beérkezett levél: a chat (Claude) spam- / kétes-gyanút JAVASOLHAT; elrejteni csak ember dönt (Gmailből semmi nem törlődik).
ALTER TABLE mail_threads
  ADD COLUMN spam_verdict      text CHECK (spam_verdict IN ('spam', 'ketes')),
  ADD COLUMN spam_reason       text NOT NULL DEFAULT '',
  ADD COLUMN spam_suggested_at timestamptz,
  ADD COLUMN spam_decided      text CHECK (spam_decided IN ('spam', 'nem_spam')),
  ADD COLUMN spam_decided_at   timestamptz,
  ADD COLUMN spam_decided_by   uuid REFERENCES users(id);
-- 2) Gmail Spam mappa: külső AI módban nem a szabályalapú szűrő dönt, hanem a chat (legit = NULL: a chatre vár).
ALTER TABLE spam_candidates ALTER COLUMN legit DROP NOT NULL;
ALTER TABLE spam_candidates
  ADD COLUMN body_excerpt text NOT NULL DEFAULT '',
  ADD COLUMN known_sender boolean NOT NULL DEFAULT false;
-- 3) A chat utasítása megváltozott (spam mező) → az ennél korábban megírt, még el nem küldött, kézzel nem átírt tervezetek egyszer
--    újra a chathez kerülnek (rewriteForNewRules), hogy a mostani beérkezett levelekről is legyen spam-ítélet (lásd 055).
INSERT INTO app_settings (key, value, updated_at) VALUES ('chat_rules_changed_at', jsonb_build_object('at', now()), now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
INSERT INTO audit_log (action, entity_type, entity_id, details)
VALUES ('chat_rules_changed', 'settings', 'chat_rules_changed_at', '{"reason": "spam mező – a meglévő tervezetek spam-ellenőrzése"}'::jsonb);
