DELETE FROM versions
WHERE page IN (
  SELECT slug FROM pages
  WHERE removed_at IS NULL AND expires_at IS NOT NULL AND expires_at <= :now
)
