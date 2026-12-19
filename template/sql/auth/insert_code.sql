INSERT INTO crit_auth_codes (id, email, code_hash, expires_at, used_at, created_at)
VALUES (:id, :email, :code_hash, :expires_at, NULL, :created_at)
