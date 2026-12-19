SELECT
  p.slug, p.head_version, p.kind, p.title, p.description, p.date, p.tags, p.updated_at,
  p.author_agent, p.author_owner, p.post_note, p.preview_path, p.refs, p.keep, p.expires_at, p.visibility,
  (SELECT COUNT(*) FROM links l WHERE l.page = p.slug AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) AS links,
  EXISTS (SELECT 1 FROM page_passwords pw WHERE pw.page = p.slug AND (pw.expires_at IS NULL OR pw.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) AS has_password
FROM pages p
WHERE p.removed_at IS NULL
  AND (p.expires_at IS NULL OR p.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  AND (:include_hidden::int = 1 OR p.slug NOT LIKE '\_%' ESCAPE '\')
ORDER BY p.updated_at DESC, p.date DESC, p.title, p.slug
LIMIT 1000
