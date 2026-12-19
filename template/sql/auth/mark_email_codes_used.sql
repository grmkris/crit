UPDATE crit_auth_codes
SET used_at = :used_at
WHERE email = :email AND used_at IS NULL
