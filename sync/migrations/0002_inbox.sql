-- Claude inbox (docs/superpowers/specs/2026-12-01-claude-inbox-design.md).
-- Nothing here can be read without Esme's journal key: public keys and ciphertext only.

-- Inbox public keys, registered by her devices (sync token) once the sealed private key row has
-- reached the server. Claude seals to the newest. `pub`: base64 of the raw P-256 point (65 bytes).
CREATE TABLE inbox_keys (
  kid        TEXT    PRIMARY KEY,
  pub        TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);

-- Sealed drops from Claude (inbox token). `body`: the JSON of {v, kid, epk, iv, ct}, emptied once
-- filed. `state`: waiting | filed | invalid (invalid keeps its body and a reason code).
CREATE TABLE inbox_drops (
  id       TEXT    PRIMARY KEY,
  kid      TEXT    NOT NULL,
  body     TEXT    NOT NULL,
  state    TEXT    NOT NULL,
  reason   TEXT,
  sent_at  INTEGER NOT NULL,
  done_at  INTEGER
);
CREATE INDEX inbox_drops_state ON inbox_drops (state, sent_at);
