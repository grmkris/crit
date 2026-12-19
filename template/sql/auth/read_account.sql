SELECT id, email, name, enabled, security_revision
FROM auth_accounts
WHERE id = :id
LIMIT 1
