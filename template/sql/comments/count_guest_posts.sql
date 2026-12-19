SELECT COUNT(*) AS posts
FROM comments
WHERE link_hash = :link_hash AND created_at >= :since
