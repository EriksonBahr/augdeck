-- C5 2.2.0: session groups (F29). Additive only: nothing is dropped or rewritten. A build older
-- than this refuses the db it migrated (C5 policy 8).
CREATE TABLE groups (
  gid TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
-- Unique case-insensitive name (C4): creation by typed name has to be unambiguous.
CREATE UNIQUE INDEX idx_groups_name ON groups(lower(name));
-- No foreign key on purpose: an orphan gid already means loose (C4), and an ON DELETE that took
-- the session with the group is exactly what C4 forbids.
ALTER TABLE sessions ADD COLUMN gid TEXT;   -- NULL = loose
