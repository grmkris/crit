UPDATE crit_auth_passkeyCredentials
SET active = 0
WHERE credential_id = :credential_id AND subject_id = :subject_id AND active = 1
RETURNING credential_id
