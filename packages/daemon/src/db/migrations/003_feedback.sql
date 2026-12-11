-- C5 1.2.0: feedback outbox (F24). `IF NOT EXISTS` because the reporter opens its own
-- connection and creates the table on any daemon that ran before this migration existed.
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, report_json TEXT NOT NULL,
  status TEXT NOT NULL,               -- pending|synced
  created_at INTEGER NOT NULL, synced_at INTEGER
);
