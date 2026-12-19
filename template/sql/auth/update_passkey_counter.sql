UPDATE crit_auth_passkeyCredentials
SET counter = :next_counter, backup_state = :backup_state, last_used_at = :now_ms
WHERE credential_id = :credential_id AND subject_id = :subject_id AND active = 1
RETURNING credential_id
