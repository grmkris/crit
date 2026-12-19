INSERT INTO crit_auth_attempts (bucket, failures, window_start)
VALUES (:bucket, 1, :window_start)
ON CONFLICT(bucket) DO UPDATE SET
  failures = CASE WHEN crit_auth_attempts.window_start < :cutoff_iso::text THEN 1 ELSE crit_auth_attempts.failures + 1 END,
  window_start = CASE WHEN crit_auth_attempts.window_start < :cutoff_iso::text THEN excluded.window_start ELSE crit_auth_attempts.window_start END
RETURNING failures
