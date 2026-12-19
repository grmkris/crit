SELECT
  p.slug, p.head_version, p.kind, p.title, p.description, p.date, p.tags, p.updated_at,
  p.author_agent, p.author_owner, p.post_note, p.preview_path, p.refs, p.keep, p.expires_at, p.visibility,
  (SELECT COUNT(*) FROM links l WHERE l.page = p.slug AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) AS links,
  EXISTS (SELECT 1 FROM page_passwords pw WHERE pw.page = p.slug AND (pw.expires_at IS NULL OR pw.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))) AS has_password
FROM pages p
JOIN links k ON k.page = p.slug
WHERE k.hash = :hash
  AND k.revoked_at IS NULL
  AND (k.expires_at IS NULL OR k.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  AND p.slug = :slug
  AND p.removed_at IS NULL
  AND (p.expires_at IS NULL OR p.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
LIMIT 1
