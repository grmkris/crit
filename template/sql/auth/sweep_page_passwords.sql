DELETE FROM page_passwords
WHERE expires_at IS NOT NULL AND expires_at <= :before_iso
