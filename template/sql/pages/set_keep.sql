UPDATE pages
SET keep = :keep, expires_at = :expires_at
WHERE slug = :slug
  AND removed_at IS NULL
  AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
RETURNING slug
