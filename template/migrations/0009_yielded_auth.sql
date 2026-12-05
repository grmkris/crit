-- @yielded/auth stateful D1 sessions + WebAuthn Passkeys + 6-digit Email OTP + OAuth 2.1 MCP server.
-- Dedicated table prefixes (`crit_auth_*`) ensure non-destructive upgrades on existing crit databases.

CREATE TABLE IF NOT EXISTS auth_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  security_revision TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS crit_auth_identifiers (
  namespace TEXT NOT NULL,
  value TEXT NOT NULL,
  module_id TEXT,
  credential_id TEXT,
  subject_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  verified_at INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_identifiers_key_0 ON crit_auth_identifiers(namespace, value);
CREATE INDEX IF NOT EXISTS crit_auth_identifiers_index_0 ON crit_auth_identifiers(subject_id, namespace, value);

CREATE TABLE IF NOT EXISTS crit_auth_credentials (
  credential_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  revision TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_credentials_key_0 ON crit_auth_credentials(credential_id);
CREATE INDEX IF NOT EXISTS crit_auth_credentials_index_0 ON crit_auth_credentials(subject_id, active, credential_id);

CREATE TABLE IF NOT EXISTS crit_auth_sessions (
  session_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  security_revision TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL,
  record TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_sessions_key_0 ON crit_auth_sessions(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_sessions_key_1 ON crit_auth_sessions(digest);
CREATE INDEX IF NOT EXISTS crit_auth_sessions_index_0 ON crit_auth_sessions(subject_id, security_revision, session_id);

CREATE TABLE IF NOT EXISTS crit_auth_pending (
  module_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  digest TEXT NOT NULL,
  version TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  binding_digest TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempt_limit INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_pending_key_0 ON crit_auth_pending(digest);
CREATE INDEX IF NOT EXISTS crit_auth_pending_index_0 ON crit_auth_pending(module_id, expires_at, digest);

CREATE TABLE IF NOT EXISTS crit_auth_passkeyCredentials (
  credential_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  protocol_credential_id TEXT NOT NULL,
  credential_key TEXT NOT NULL,
  user_handle TEXT NOT NULL,
  public_key TEXT NOT NULL,
  algorithm INTEGER NOT NULL,
  profile TEXT NOT NULL,
  credential_revision TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  primary_sign_in INTEGER NOT NULL DEFAULT 1,
  enrollment_user_verified INTEGER NOT NULL DEFAULT 1,
  backup_eligible INTEGER NOT NULL DEFAULT 0,
  backup_state INTEGER NOT NULL DEFAULT 0,
  counter INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_passkeyCredentials_key_0 ON crit_auth_passkeyCredentials(credential_id);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_passkeyCredentials_key_1 ON crit_auth_passkeyCredentials(credential_key);

CREATE TABLE IF NOT EXISTS crit_auth_passkeyFlows (
  module_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  request_binding_verifier TEXT NOT NULL,
  request_binding_expires_at INTEGER NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS crit_auth_passkeyFlows_key_0 ON crit_auth_passkeyFlows(module_id, flow_id);

CREATE TABLE IF NOT EXISTS crit_auth_codes (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_crit_auth_codes_email ON crit_auth_codes(email, expires_at DESC);

CREATE TABLE IF NOT EXISTS crit_auth_attempts (
  bucket TEXT PRIMARY KEY NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_grants (
  namespace TEXT NOT NULL,
  id TEXT NOT NULL,
  version TEXT NOT NULL,
  record TEXT NOT NULL,
  subject_id TEXT,
  client_id TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (namespace, id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_version ON oauth_grants(version);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_subject ON oauth_grants(subject_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris_json TEXT NOT NULL,
  application_type TEXT NOT NULL DEFAULT 'native',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_assertions (
  namespace TEXT NOT NULL,
  receipt TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, receipt)
);

CREATE TABLE IF NOT EXISTS oauth_grant_policies (
  grant_id TEXT PRIMARY KEY,
  scopes_json TEXT NOT NULL,
  agent_name TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
