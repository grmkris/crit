UPDATE auth_accounts
SET security_revision = :next_revision
WHERE id = :subject_id AND enabled = 1 AND security_revision = :expected_revision
RETURNING id
