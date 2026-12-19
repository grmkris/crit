INSERT INTO pages (
  slug, head_version, kind, title, description, date, tags, created_at, updated_at,
  removed_at, expires_at, visibility, visibility_by, visibility_at, author_agent, author_owner, post_note,
  preview_path, refs
)
VALUES (
  :slug, :number, :kind, :title, :description, :date, :tags, :now, :now,
  NULL, :expires_at, COALESCE(NULLIF(:visibility, ''), 'team'),
  CASE WHEN :visibility = '' THEN NULL ELSE 'agent' END,
  CASE WHEN :visibility = '' THEN NULL ELSE :now END,
  :author_agent, :author_owner, :post_note, :preview_path, :refs
)
ON CONFLICT (slug) DO UPDATE SET
  head_version = excluded.head_version,
  kind = excluded.kind,
  title = excluded.title,
  description = excluded.description,
  date = excluded.date,
  tags = excluded.tags,
  updated_at = excluded.updated_at,
  removed_at = NULL,
  expires_at = CASE WHEN pages.keep = 1 THEN NULL ELSE excluded.expires_at END,
  visibility = COALESCE(NULLIF(:visibility, ''), pages.visibility),
  visibility_by = CASE WHEN :visibility = '' THEN pages.visibility_by ELSE 'agent' END,
  visibility_at = CASE WHEN :visibility = '' THEN pages.visibility_at ELSE :now END,
  author_agent = CASE WHEN :author_agent = '' THEN pages.author_agent ELSE :author_agent END,
  author_owner = CASE WHEN :author_owner = '' THEN pages.author_owner ELSE :author_owner END,
  post_note = excluded.post_note,
  preview_path = excluded.preview_path,
  refs = excluded.refs
