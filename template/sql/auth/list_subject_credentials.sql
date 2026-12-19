SELECT credential_id, revision
FROM crit_auth_credentials
WHERE subject_id = :subject_id AND active = 1
ORDER BY credential_id ASC
