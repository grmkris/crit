INSERT OR IGNORE INTO blobs (sha256, size, created_at, seen_at, flagged)
VALUES (:sha256, :size, :now, :now, :flagged)
