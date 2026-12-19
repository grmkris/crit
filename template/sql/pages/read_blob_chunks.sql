SELECT idx, data
FROM blob_chunks
WHERE sha256 = :sha256 AND idx BETWEEN :start_idx AND :end_idx
ORDER BY idx
