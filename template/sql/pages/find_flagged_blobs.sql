SELECT sha256, flagged
FROM blobs
WHERE flagged IS NOT NULL AND sha256 IN (SELECT value FROM json_each(:hashes_json))
