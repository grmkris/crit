DELETE FROM page_passwords
WHERE page = :slug
RETURNING page
