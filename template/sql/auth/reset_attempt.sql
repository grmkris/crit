INSERT INTO crit_auth_attempts (bucket, failures, window_start)
VALUES (:bucket, 1, :window_start)
ON CONFLICT(bucket) DO UPDATE SET failures = 1, window_start = excluded.window_start
