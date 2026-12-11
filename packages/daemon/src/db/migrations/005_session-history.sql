-- C5 2.3.0: session history (F33). Additive only: a build older than C5 policy 8 rolled back past
-- it keeps serving every session, archived ones included, as plain tabs.
ALTER TABLE sessions ADD COLUMN last_active_at INTEGER;   -- NULL = read as last_event_at
ALTER TABLE sessions ADD COLUMN archived_at INTEGER;      -- NULL = visible
ALTER TABLE sessions ADD COLUMN restored_at INTEGER;
-- The best record of activity that existed before this column did.
UPDATE sessions SET last_active_at = last_event_at;
