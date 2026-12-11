CREATE TABLE sessions (
  sid TEXT PRIMARY KEY, name TEXT NOT NULL, cwd TEXT NOT NULL,
  claude_session_id TEXT, state TEXT NOT NULL,
  keep_hot INTEGER NOT NULL DEFAULT 0, goal TEXT,
  created_at INTEGER NOT NULL, last_event_at INTEGER NOT NULL,
  parked_at INTEGER, dead_at INTEGER
);
CREATE TABLE asks (
  ask_id TEXT PRIMARY KEY, sid TEXT NOT NULL, question TEXT NOT NULL,
  options_json TEXT NOT NULL, context_md TEXT,
  status TEXT NOT NULL,              -- pending|answered|dismissed|expired
  choice_id TEXT, free_text TEXT,
  created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE TABLE panels (
  panel_id TEXT NOT NULL, sid TEXT NOT NULL, title TEXT NOT NULL,
  kind TEXT NOT NULL, content_json TEXT NOT NULL,
  placement TEXT NOT NULL, pin INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (panel_id, sid)
);
CREATE TABLE events (                -- activity feed; ring
  seq INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
  sid TEXT, type TEXT NOT NULL, payload_json TEXT NOT NULL
);
CREATE TABLE layouts ( id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL );
CREATE TABLE kv ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
CREATE INDEX idx_events_sid ON events(sid, seq);
