-- Exercise backup (docs/superpowers/specs/2027-01-01-exercise-backup-design.md): the last copy of her
-- finished Mental health exercises, for her partner to read. One row. Readable (not sealed), by her choice.
-- Starts off: she turns it on once she has ticked any older day private. Off: the copy is gone.
CREATE TABLE exercise_backup (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  is_on    INTEGER NOT NULL DEFAULT 0,
  body     TEXT,
  hash     TEXT,
  days     INTEGER NOT NULL DEFAULT 0,
  saved_at INTEGER,
  -- The sync cursor the copy was built at: a private tick or exercise change newer than it hides every answer (exerciseBackup.ts).
  built_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO exercise_backup (id) VALUES (1);
