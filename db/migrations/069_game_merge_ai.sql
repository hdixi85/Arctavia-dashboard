-- Duplikált játék-adatlapok: a Claude dönt (Dani 2026-12-17: „ezt nem nekem kellene megállapítani, hanem az agentnek”).
-- ugyanaz → az app összevonja; kulon → elutasítva (többet nem kérdez); bizonytalan → nyitott marad, az embernél (a Claude indoklásával).
ALTER TABLE game_merge_suggestions
  ADD COLUMN ai_verdict text CHECK (ai_verdict IN ('ugyanaz', 'kulon', 'bizonytalan')),
  ADD COLUMN ai_reason text NOT NULL DEFAULT '',
  ADD COLUMN ai_evidence text NOT NULL DEFAULT '',
  ADD COLUMN ai_at timestamptz;
