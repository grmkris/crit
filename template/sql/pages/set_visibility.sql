UPDATE pages
SET visibility = :visibility, visibility_by = :by, visibility_at = :now
WHERE slug = :slug
  AND removed_at IS NULL
  AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
RETURNING slug
