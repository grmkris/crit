INSERT OR IGNORE INTO oauth_assertions (namespace, receipt, expires_at)
VALUES (:namespace, :receipt, :expires_at)
RETURNING receipt
