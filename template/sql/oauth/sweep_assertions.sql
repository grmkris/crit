DELETE FROM oauth_assertions WHERE expires_at < :now_ms
