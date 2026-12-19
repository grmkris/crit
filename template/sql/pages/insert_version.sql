INSERT INTO versions (
  page, number, manifest, created_at, idempotency_key, allowed_secrets,
  author_agent, author_owner, post_note
)
VALUES (
  :slug, :number, :manifest, :now, :key, :allowed_secrets,
  :author_agent, :author_owner, :post_note
)
