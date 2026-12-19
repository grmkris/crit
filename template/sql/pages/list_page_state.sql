SELECT state_key, value_json, updated_by, updated_at
FROM page_state
WHERE slug = :slug
ORDER BY state_key
