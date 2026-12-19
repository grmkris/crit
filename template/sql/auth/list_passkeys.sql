SELECT
  credential_id, subject_id, rp_id, protocol_credential_id, credential_key,
  user_handle, public_key, algorithm, profile, credential_revision,
  active, primary_sign_in, enrollment_user_verified,
  backup_eligible, backup_state, counter, name, created_at, last_used_at
FROM crit_auth_passkeyCredentials
WHERE subject_id = :subject_id AND active = 1
ORDER BY created_at ASC, credential_id ASC
LIMIT :limit::int
