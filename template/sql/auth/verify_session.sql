SELECT
  s.session_id, s.subject_id, s.digest, s.security_revision,
  s.issued_at, s.expires_at, s.absolute_expires_at, s.record
FROM crit_auth_sessions s
JOIN auth_accounts a ON a.id = s.subject_id
WHERE s.digest = :digest
  AND a.enabled = 1
  AND a.security_revision = s.security_revision
  AND s.expires_at > :now_ms
  AND s.absolute_expires_at >= s.expires_at
LIMIT 1
