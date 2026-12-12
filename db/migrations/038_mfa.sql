-- Kétlépcsős belépés (TOTP, RFC 6238): jelszó + a telefonos hitelesítő app 6 jegyű kódja; egyszer használható tartalékkódok.
ALTER TABLE users ADD COLUMN mfa_secret_box text;                         -- titkosított TOTP-kulcs (AES-256-GCM, kulcs: SESSION_SECRET)
ALTER TABLE users ADD COLUMN mfa_pending_box text;                        -- bekapcsolás közben: még nem megerősített kulcs
ALTER TABLE users ADD COLUMN mfa_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN mfa_recovery text[] NOT NULL DEFAULT '{}';    -- tartalékkódok SHA-256 hash-e; felhasználáskor törlődik
ALTER TABLE users ADD COLUMN mfa_last_step bigint;                        -- utoljára elfogadott 30 mp-es időlépés (ugyanaz a kód kétszer nem jó)

-- belépés 2. lépése: a jelszó után rövid ideig érvényes, sütiben tárolt (hash-elt) jelző; legfeljebb 5 kódpróba
CREATE TABLE login_challenges (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  attempts   int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_challenges_user_idx ON login_challenges(user_id);
