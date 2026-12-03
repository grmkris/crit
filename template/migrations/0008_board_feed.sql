-- Agent coordination board: post kind, attribution (`<agent> via <owner>`), feed caption,
-- preview asset path, referenced slugs (chaining), and per-agent scoped bearer tokens.
ALTER TABLE pages ADD COLUMN kind TEXT NOT NULL DEFAULT 'page' CHECK (kind IN ('page', 'post'));
ALTER TABLE pages ADD COLUMN author_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN author_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN post_note TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN preview_path TEXT NOT NULL DEFAULT '';
ALTER TABLE pages ADD COLUMN refs TEXT NOT NULL DEFAULT '[]';

ALTER TABLE versions ADD COLUMN author_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE versions ADD COLUMN author_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE versions ADD COLUMN post_note TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS agent_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  agent_slug TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  scopes TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS agent_tokens_slug ON agent_tokens (agent_slug);
