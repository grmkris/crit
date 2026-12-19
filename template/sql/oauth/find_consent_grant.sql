SELECT id
FROM oauth_grants
WHERE version = :version AND json_extract(record, '$.status') = 'Consent'
LIMIT 1
