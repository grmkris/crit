SELECT CAST(value AS TEXT) AS value
FROM json_each(:hashes_json)
WHERE value NOT IN (SELECT sha256 FROM blobs)
