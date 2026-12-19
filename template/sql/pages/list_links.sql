SELECT l.id, l.created_at, l.expires_at
FROM links l
WHERE l.page = :slug
  AND l.id IS NOT NULL
  AND l.revoked_at IS NULL
  AND (l.expires_at IS NULL OR l.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ORDER BY l.created_at, l.id
