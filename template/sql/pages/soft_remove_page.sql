UPDATE pages
SET removed_at = :now, updated_at = :now, visibility = 'team', visibility_by = NULL, visibility_at = NULL
WHERE slug = :slug AND removed_at IS NULL
RETURNING slug
