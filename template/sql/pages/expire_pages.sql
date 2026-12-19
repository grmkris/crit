UPDATE pages
SET removed_at = :now, updated_at = :now
WHERE removed_at IS NULL AND expires_at IS NOT NULL AND expires_at <= :now
RETURNING slug
