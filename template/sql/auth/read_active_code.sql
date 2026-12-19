SELECT id, code_hash, expires_at
FROM crit_auth_codes
WHERE email = :email AND code_hash = :code_hash AND used_at IS NULL AND expires_at > :now_iso
ORDER BY expires_at DESC
LIMIT 1
