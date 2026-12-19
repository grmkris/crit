SELECT
  g.id, g.record, g.subject_id, g.client_id,
  COALESCE(NULLIF(g.client_name, ''), c.name, g.client_id) AS client_name,
  g.expires_at, g.created_at
FROM oauth_grants g
LEFT JOIN oauth_clients c ON c.client_id = g.client_id
WHERE json_extract(g.record, '$.status') = 'Active' AND g.expires_at > :now_ms
ORDER BY g.created_at DESC
LIMIT 100
