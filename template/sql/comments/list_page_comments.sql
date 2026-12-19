SELECT
  id, page, slug, anchor, anchor_text, author, author_kind, author_key_hash,
  body, created_at, parent_id, status, status_by, status_at, link_hash
FROM comments
WHERE page = :page
ORDER BY created_at, id
LIMIT 2000
