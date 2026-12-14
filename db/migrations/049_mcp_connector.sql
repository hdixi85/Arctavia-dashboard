-- Hangasszisztens „B” (Dani döntése, 2026-12-14): Claude-csatlakozó (MCP) OAuth 2.1-gyel. Alapból KI – admin kapcsolja be.
-- Az 1. fázis csak olvas: semmit nem módosít, levelet nem küld. Minden hívás naplózva (audit_log).

-- Claude mint OAuth-kliens (automatikus regisztráció, RFC 7591). Csak claude.ai / claude.com visszahívási cím fogadható el.
CREATE TABLE mcp_clients (
  id             text PRIMARY KEY,                        -- client_id (véletlen)
  name           text NOT NULL DEFAULT '',
  redirect_uris  text[] NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Egyszer használható engedélykód (10 perc), PKCE S256. Csak a hash tárolódik.
CREATE TABLE mcp_codes (
  code_hash      text PRIMARY KEY,
  client_id      text NOT NULL REFERENCES mcp_clients(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri   text NOT NULL,
  challenge      text NOT NULL,
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);

-- Hozzáférés (egy engedély = egy sor): rövid életű hozzáférési kulcs + forgó frissítő kulcs. Csak hash. Visszavonható.
CREATE TABLE mcp_grants (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id          text NOT NULL REFERENCES mcp_clients(id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_hash        text UNIQUE,
  access_expires_at  timestamptz,
  refresh_hash       text UNIQUE,
  refresh_expires_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz,
  revoked_at         timestamptz
);
CREATE INDEX mcp_grants_user_idx ON mcp_grants(user_id) WHERE revoked_at IS NULL;
