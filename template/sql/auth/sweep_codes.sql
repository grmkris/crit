DELETE FROM crit_auth_codes WHERE expires_at < :now_iso OR used_at IS NOT NULL
