INSERT INTO crit_auth_passkeyCredentials (
  credential_id, subject_id, rp_id, protocol_credential_id, credential_key,
  user_handle, public_key, algorithm, profile, credential_revision,
  active, primary_sign_in, enrollment_user_verified,
  backup_eligible, backup_state, counter, name, created_at, last_used_at
)
SELECT
  :credential_id, :subject_id, :rp_id, :protocol_credential_id, :credential_key,
  :user_handle, :public_key, :algorithm, :profile, :credential_revision,
  1, :primary_sign_in, :enrollment_user_verified,
  :backup_eligible, :backup_state, :counter, :name, :created_at, NULL
FROM auth_accounts
WHERE id = :subject_id
  AND enabled = 1
  AND security_revision = :expected_revision
  AND (
    SELECT COUNT(*)
    FROM crit_auth_passkeyCredentials
    WHERE subject_id = :subject_id AND active = 1
  ) < :max_credentials::int
RETURNING credential_id, name, primary_sign_in, created_at
