SELECT
  c.credential_id, c.subject_id, c.rp_id, c.protocol_credential_id, c.credential_key,
  c.user_handle, c.public_key, c.algorithm, c.profile, c.credential_revision,
  c.active, c.primary_sign_in, c.enrollment_user_verified,
  c.backup_eligible, c.backup_state, c.counter, c.name, c.created_at, c.last_used_at,
  a.security_revision, a.enabled
FROM crit_auth_passkeyCredentials c
JOIN auth_accounts a ON a.id = c.subject_id
WHERE c.credential_id = :credential_id AND c.subject_id = :subject_id AND c.active = 1 AND a.enabled = 1
LIMIT 1
