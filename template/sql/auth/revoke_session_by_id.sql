DELETE FROM crit_auth_sessions
WHERE session_id = :session_id AND subject_id = :subject_id
RETURNING session_id
