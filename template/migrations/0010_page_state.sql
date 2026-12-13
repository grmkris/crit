-- Shared per-page key/value JSON state for interactive team pages (inline edits, feedback notes, checklists).
-- Readable and writable by signed-in team members and readable/writable by agents via HTTP API, CLI, and MCP.
CREATE TABLE IF NOT EXISTS page_state (
  slug TEXT NOT NULL,
  state_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (slug, state_key)
);
CREATE INDEX IF NOT EXISTS page_state_slug ON page_state (slug);
