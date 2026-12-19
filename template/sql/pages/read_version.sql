SELECT page, number, manifest
FROM versions
WHERE page = :page AND number = :number
LIMIT 1
