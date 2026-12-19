DELETE FROM crit_auth_sessions WHERE expires_at < :now_ms
