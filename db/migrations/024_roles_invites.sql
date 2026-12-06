-- Szerepek (Admin / Csapattag / Közreműködő / Olvasó) és meghívó link
ALTER TABLE users DROP CONSTRAINT users_role_check;
UPDATE users SET role = 'csapattag' WHERE role = 'member';
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'csapattag';
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'csapattag', 'kozremukodo', 'olvaso'));
-- Olvasónál: mely fülek látszanak (projektek, jatekok, kreatorok); a többi szerepnél nem használt
ALTER TABLE users ADD COLUMN tabs text[] NOT NULL DEFAULT '{}';

CREATE TABLE invitations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  name        text NOT NULL,
  role        text NOT NULL CHECK (role IN ('admin', 'csapattag', 'kozremukodo', 'olvaso')),
  tabs        text[] NOT NULL DEFAULT '{}',
  token_hash  text NOT NULL UNIQUE,          -- a link titkos részének SHA-256 hash-e (maga a link nincs tárolva)
  expires_at  timestamptz NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,                   -- e-mailben elküldve (info@-ról)
  accepted_at timestamptz,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  revoked_at  timestamptz
);
CREATE INDEX invitations_email_idx ON invitations(lower(email));
