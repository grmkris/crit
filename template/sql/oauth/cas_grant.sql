UPDATE oauth_grants
SET version = :next_version, record = :record, subject_id = :subject_id, expires_at = :expires_at
WHERE namespace = :namespace
  AND id = :id
  AND version = :expected_version
  AND json_extract(record, '$.status') != 'Revoked'
RETURNING id
