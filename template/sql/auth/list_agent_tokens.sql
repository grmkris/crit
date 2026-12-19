SELECT id, agent_slug, agent_name, owner_email, owner_name, scopes, created_at, revoked_at, last_used_at
FROM agent_tokens
WHERE revoked_at IS NULL
ORDER BY created_at DESC
LIMIT 200
