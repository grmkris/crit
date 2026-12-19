INSERT OR IGNORE INTO crit_auth_passkeyFlows (
  module_id, flow_id, purpose, snapshot,
  request_binding_verifier, request_binding_expires_at, issued_at, expires_at
)
VALUES (
  :module_id, :flow_id, :purpose, :snapshot,
  :request_binding_verifier, :request_binding_expires_at, :issued_at, :expires_at
)
RETURNING flow_id
