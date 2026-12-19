INSERT INTO oauth_grant_policies (grant_id, scopes_json, agent_name, client_name, updated_at)
VALUES (:grant_id, :scopes_json, :agent_name, :client_name, :updated_at)
ON CONFLICT(grant_id) DO UPDATE SET
  scopes_json = excluded.scopes_json,
  agent_name = excluded.agent_name,
  client_name = excluded.client_name,
  updated_at = excluded.updated_at
