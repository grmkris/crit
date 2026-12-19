INSERT INTO crit_auth_sessions (
  session_id, subject_id, digest, security_revision,
  issued_at, expires_at, absolute_expires_at, record
)
SELECT
  :session_id, :subject_id, :digest, :expected_revision,
  :issued_at, :expires_at, :absolute_expires_at, :record
FROM auth_accounts
WHERE id = :subject_id AND enabled = 1 AND security_revision = :expected_revision
RETURNING session_id
