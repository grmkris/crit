DELETE FROM crit_auth_pending WHERE expires_at < :now_ms
