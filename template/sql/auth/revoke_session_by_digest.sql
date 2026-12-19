DELETE FROM crit_auth_sessions
WHERE digest = :digest
RETURNING session_id
