DELETE FROM versions
WHERE page = :slug AND number <= :max_number
