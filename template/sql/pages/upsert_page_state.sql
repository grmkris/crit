INSERT INTO page_state (slug, state_key, value_json, updated_by, updated_at)
VALUES (:slug, :state_key, :value_json, :updated_by, :updated_at)
ON CONFLICT(slug, state_key) DO UPDATE SET
  value_json = excluded.value_json,
  updated_by = excluded.updated_by,
  updated_at = excluded.updated_at
