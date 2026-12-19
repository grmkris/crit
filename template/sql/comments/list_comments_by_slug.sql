SELECT
  c.id, c.page, c.slug, c.anchor, c.anchor_text, c.author, c.author_kind, c.author_key_hash,
  c.body, c.created_at, c.parent_id, c.status, c.status_by, c.status_at, c.link_hash,
  p.title AS page_title,
  CASE WHEN p.slug IS NULL OR p.removed_at IS NOT NULL THEN 1 ELSE 0 END AS page_removed
FROM comments c
LEFT JOIN pages p ON p.slug = c.slug
WHERE c.slug = :slug
ORDER BY c.slug, c.page, c.created_at, c.id
LIMIT 5000
