UPDATE crit_auth_attempts
SET failures = failures + 1
WHERE bucket = :bucket
