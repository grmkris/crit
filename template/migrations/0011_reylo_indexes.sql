-- Additive indexes for indexed lookups and sweeps verified by `reylo lint`.
CREATE INDEX IF NOT EXISTS idx_crit_auth_passkeys_subject ON crit_auth_passkeyCredentials(subject_id, active, created_at);
CREATE INDEX IF NOT EXISTS idx_crit_auth_attempts_window ON crit_auth_attempts(window_start);
CREATE INDEX IF NOT EXISTS idx_crit_auth_sessions_expires ON crit_auth_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_crit_auth_pending_expires ON crit_auth_pending(expires_at);
CREATE INDEX IF NOT EXISTS idx_crit_auth_passkey_flows_expires ON crit_auth_passkeyFlows(expires_at);
CREATE INDEX IF NOT EXISTS idx_page_passwords_expires ON page_passwords(expires_at);
CREATE INDEX IF NOT EXISTS idx_agent_tokens_revoked_created ON agent_tokens(revoked_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_expires ON oauth_grants(expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_id ON oauth_grants(id);
CREATE INDEX IF NOT EXISTS idx_oauth_assertions_expires ON oauth_assertions(expires_at);
CREATE INDEX IF NOT EXISTS idx_pages_removed ON pages(removed_at);
CREATE INDEX IF NOT EXISTS idx_blobs_seen_or_created ON blobs(COALESCE(seen_at, created_at));
CREATE INDEX IF NOT EXISTS idx_versions_number ON versions(number);
