INSERT INTO page_passwords (page, salt, hash, version, expires_at, updated_at)
VALUES (:slug, :salt, :hash, 1, :expires_at, :updated_at)
ON CONFLICT(page) DO UPDATE SET
  salt = excluded.salt,
  hash = excluded.hash,
  version = page_passwords.version + 1,
  expires_at = excluded.expires_at,
  updated_at = excluded.updated_at
RETURNING page, salt, hash, version, expires_at
