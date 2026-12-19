SELECT record
FROM oauth_grants
WHERE namespace = :namespace AND id = :id
LIMIT 1
