-- Run at every start (spring.sql.init.mode=always); IF NOT EXISTS keeps the data.

-- One row per event id: the primary key is what drops repeated deliveries.
CREATE TABLE IF NOT EXISTS processed_events (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  created     INTEGER NOT NULL,
  received_at TEXT NOT NULL
);

-- One row per room session (rm_...), from room.started and room.finished.
CREATE TABLE IF NOT EXISTS room_sessions (
  sid                 TEXT PRIMARY KEY,
  name                TEXT,
  started_at          TEXT,
  finished_at         TEXT,
  participant_minutes INTEGER
);

-- One row per participant session (pa_...), from participant.joined and participant.left.
CREATE TABLE IF NOT EXISTS attendees (
  participant_sid TEXT PRIMARY KEY,
  room_sid        TEXT,
  identity        TEXT,
  name            TEXT,
  joined_at       TEXT,
  left_at         TEXT,
  reason          TEXT
);
