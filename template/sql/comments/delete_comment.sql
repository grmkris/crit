DELETE FROM comments
WHERE id = :id
  AND author_key_hash = :key_hash
  AND NOT EXISTS (SELECT 1 FROM comments r WHERE r.parent_id = :id)
RETURNING id
