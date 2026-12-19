UPDATE links
SET revoked_at = :now
WHERE page = :slug AND id = :id AND revoked_at IS NULL
RETURNING id
