SELECT sha256
FROM blobs
WHERE COALESCE(seen_at, created_at) <= :before
  AND sha256 NOT IN (
    SELECT json_extract(file.value, '$.sha256')
    FROM versions, json_each(versions.manifest) AS file
  )
LIMIT :limit::int
