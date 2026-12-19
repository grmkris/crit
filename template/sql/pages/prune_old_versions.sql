DELETE FROM versions
WHERE number <= (SELECT head_version FROM pages WHERE pages.slug = versions.page) - :kept_versions::int
