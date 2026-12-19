UPDATE crit_auth_sessions
SET digest = :next_digest, issued_at = :issued_at, expires_at = :next_expires_at, record = :record
WHERE session_id = :session_id
  AND subject_id = :subject_id
  AND digest = :current_digest
  AND security_revision = :expected_revision
  AND expires_at > :now_ms
  AND absolute_expires_at > :now_ms
  AND absolute_expires_at >= :next_expires_at
  AND EXISTS (
    SELECT 1
    FROM auth_accounts
    WHERE id = :subject_id AND enabled = 1 AND security_revision = :expected_revision
  )
RETURNING session_id
