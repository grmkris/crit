INSERT OR IGNORE INTO oauth_grants (
  namespace, id, version, record, subject_id, client_id, client_name, expires_at, created_at
)
VALUES (
  :namespace, :id, :version, :record, :subject_id, :client_id, '', :expires_at, :created_at
)
RETURNING id
