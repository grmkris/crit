UPDATE links
SET revoked_at = :now
WHERE page = :slug AND revoked_at IS NULL
RETURNING hash
