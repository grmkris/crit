INSERT INTO comments (
  id, page, slug, anchor, anchor_text, author, author_kind, author_key_hash,
  body, created_at, parent_id, status, status_by, status_at, link_hash
)
VALUES (
  :id, :page, :slug, :anchor, :anchor_text, :author, :author_kind, :author_key_hash,
  :body, :created_at, :parent_id, :status, :status_by, :status_at, :link_hash
)
