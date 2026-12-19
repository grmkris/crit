UPDATE crit_auth_codes
SET used_at = :used_at
WHERE id = :id AND used_at IS NULL AND expires_at > :used_at
RETURNING id
