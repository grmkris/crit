UPDATE oauth_grants
SET client_name = :client_name
WHERE id = :grant_id
