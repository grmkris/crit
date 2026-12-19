SELECT failures, window_start
FROM crit_auth_attempts
WHERE bucket = :bucket
LIMIT 1
