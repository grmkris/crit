DELETE FROM crit_auth_passkeyFlows WHERE expires_at < :now_ms
