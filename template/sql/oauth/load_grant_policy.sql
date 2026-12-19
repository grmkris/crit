SELECT grant_id, scopes_json, agent_name, client_name
FROM oauth_grant_policies
WHERE grant_id = :grant_id
LIMIT 1
