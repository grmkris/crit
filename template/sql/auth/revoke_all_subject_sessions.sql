DELETE FROM crit_auth_sessions
WHERE subject_id = :subject_id
  AND security_revision != :next_revision
  AND EXISTS (
    SELECT 1
    FROM auth_accounts
    WHERE id = :subject_id AND enabled = 1 AND security_revision = :next_revision
  )
