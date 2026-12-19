SELECT
  s.session_id, s.subject_id, s.security_revision,
  s.issued_at, s.expires_at, s.absolute_expires_at, s.record
FROM crit_auth_sessions s
JOIN auth_accounts a ON a.id = s.subject_id
WHERE s.subject_id = :subject_id
  AND a.enabled = 1
  AND a.security_revision = s.security_revision
  AND s.expires_at > :now_ms
ORDER BY s.issued_at DESC, s.session_id DESC
LIMIT :limit::int
