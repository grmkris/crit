SELECT v.page, json_array_length(v.manifest) AS files
FROM versions v
JOIN pages p ON p.slug = v.page AND p.head_version = v.number
WHERE p.removed_at IS NULL
