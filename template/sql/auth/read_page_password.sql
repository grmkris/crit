SELECT page, salt, hash, version, expires_at
FROM page_passwords
WHERE page = :slug AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
LIMIT 1
