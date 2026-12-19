DELETE FROM blobs
WHERE sha256 IN (SELECT value FROM json_each(:shas_json))
