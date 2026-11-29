-- Optional D1 chunked blob storage (`storage: 'd1'`) for Cloudflare accounts without R2 enabled.
CREATE TABLE IF NOT EXISTS blob_chunks (
  sha256 TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (sha256, idx)
);
