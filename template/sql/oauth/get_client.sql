SELECT client_id, name, redirect_uris_json, application_type
FROM oauth_clients
WHERE client_id = :client_id
LIMIT 1
