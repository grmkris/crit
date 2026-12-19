UPDATE agent_tokens
SET last_used_at = :last_used_at
WHERE id = :id
