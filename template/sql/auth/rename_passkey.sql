UPDATE crit_auth_passkeyCredentials
SET name = :name
WHERE credential_id = :credential_id AND subject_id = :subject_id AND active = 1
RETURNING credential_id, name, primary_sign_in, created_at, last_used_at
