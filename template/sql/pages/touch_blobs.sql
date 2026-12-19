UPDATE blobs
SET seen_at = :now
WHERE sha256 IN (SELECT value FROM json_each(:hashes_json))
