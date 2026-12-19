DELETE FROM crit_auth_passkeyFlows
WHERE module_id = :module_id
  AND flow_id = :flow_id
  AND purpose = :purpose
  AND request_binding_verifier = :verifier
  AND expires_at > :now_ms
  AND request_binding_expires_at > :now_ms
RETURNING flow_id
