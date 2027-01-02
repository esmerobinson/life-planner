-- Exercise backup (docs/superpowers/specs/2027-01-01-exercise-backup-design.md): the last copy of her
-- finished Mental health exercises, for her partner to read. One row. Readable (not sealed), by her choice.
-- Starts off: she turns it on once she has ticked any older day private. Off: the copy is gone.
CREATE TABLE exercise_backup (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  is_on    INTEGER NOT NULL DEFAULT 0,
  body     TEXT,
  hash     TEXT,
  days     INTEGER NOT NULL DEFAULT 0,
  saved_at INTEGER
);
INSERT INTO exercise_backup (id) VALUES (1);
