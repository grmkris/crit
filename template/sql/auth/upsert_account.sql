INSERT INTO auth_accounts (id, email, name, enabled, security_revision)
VALUES (:id, :email, :name, 1, 'rev-1')
ON CONFLICT(id) DO UPDATE SET name = excluded.name, enabled = 1
