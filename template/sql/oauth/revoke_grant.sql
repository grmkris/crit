UPDATE oauth_grants
SET record = json_set(record, '$.status', 'Revoked')
WHERE namespace = :namespace AND id = :id
