SELECT page, number, manifest
FROM versions
WHERE idempotency_key = :key
LIMIT 1
