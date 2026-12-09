-- Applied with `npx wrangler d1 migrations apply purpleume-webhooks`.

-- One row per event id. The primary key decides which delivery is first:
-- INSERT OR IGNORE changes nothing for an id that is already here.
CREATE TABLE processed_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  created INTEGER NOT NULL, -- the event's time, Unix seconds
  source TEXT NOT NULL,     -- 'webhook' or 'catch-up'
  received_at INTEGER NOT NULL
);
CREATE INDEX processed_events_created ON processed_events (created);

-- moderation.flagged, for staff to review.
CREATE TABLE moderation_flags (
  event_id TEXT PRIMARY KEY,
  incident_id TEXT,
  room TEXT NOT NULL,
  identity TEXT NOT NULL,
  track TEXT,
  category TEXT NOT NULL,
  score REAL,
  action TEXT,
  created INTEGER NOT NULL
);

-- One row per region: whether moderation works there right now.
CREATE TABLE moderation_status (
  region TEXT PRIMARY KEY,
  available INTEGER NOT NULL,
  fail_mode TEXT,
  since INTEGER NOT NULL -- the time of the event that set it
);

-- The catch-up's bookmark: the created time of the newest event it read.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
