UPDATE links
SET revoked_at = :now
WHERE revoked_at IS NULL
  AND page IN (
    SELECT slug FROM pages
    WHERE removed_at IS NULL AND expires_at IS NOT NULL AND expires_at <= :now
  )
