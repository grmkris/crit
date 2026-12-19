INSERT INTO crit_auth_credentials (credential_id, subject_id, revision, active)
VALUES (:credential_id, :subject_id, 'rev-1', 1)
ON CONFLICT(credential_id) DO UPDATE SET active = 1
