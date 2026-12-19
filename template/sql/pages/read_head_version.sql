SELECT head_version
FROM pages
WHERE slug = :slug
LIMIT 1
