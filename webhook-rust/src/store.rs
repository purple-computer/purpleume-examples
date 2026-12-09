//! The SQLite file: every event once (its id is the primary key), and the two
//! tables the events keep up to date, rooms and the tracks published in them.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::Value;
use std::sync::Mutex;

/// The members of the envelope this receiver reads. `data` stays a JSON value
/// because its shape depends on `type`, and types are added over time.
#[derive(Debug, Clone, Deserialize)]
pub struct Event {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub created: i64,
    #[serde(default)]
    pub data: Value,
}

/// A track that is being published now, in a room that has not finished.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveTrack {
    pub room: String,
    pub identity: String,
    pub source: String,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  created INTEGER NOT NULL,
  body TEXT NOT NULL,
  handled_at INTEGER
);
CREATE TABLE IF NOT EXISTS live_rooms (
  sid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  started INTEGER,
  finished INTEGER,
  participant_minutes INTEGER
);
CREATE TABLE IF NOT EXISTS live_tracks (
  sid TEXT PRIMARY KEY,
  room_sid TEXT NOT NULL,
  room TEXT NOT NULL,
  identity TEXT NOT NULL,
  source TEXT NOT NULL,
  published INTEGER NOT NULL,
  changed INTEGER NOT NULL
);
";

pub struct Store {
    conn: Mutex<Connection>,
}

fn s<'a>(v: &'a Value, path: &[&str]) -> &'a str {
    let mut cur = v;
    for key in path {
        cur = &cur[*key];
    }
    cur.as_str().unwrap_or("")
}

impl Store {
    /// Opens (or creates) the file. ":memory:" gives a database for tests.
    pub fn open(path: &str) -> rusqlite::Result<Store> {
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        conn.execute_batch(SCHEMA)?;
        Ok(Store { conn: Mutex::new(conn) })
    }

    /// Records the event. Returns false when its id was recorded before: a
    /// retry or a resend, which must not be handled again.
    pub fn record(&self, event: &Event, body: &str) -> rusqlite::Result<bool> {
        let conn = self.conn.lock().unwrap();
        let inserted = conn.execute(
            "INSERT INTO events (id, type, created, body) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (id) DO NOTHING",
            params![event.id, event.kind, event.created, body],
        )?;
        Ok(inserted == 1)
    }

    /// Events recorded but not handled yet: the worker had not reached them
    /// when the process stopped. They are handled at the next start.
    pub fn unhandled(&self) -> rusqlite::Result<Vec<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id FROM events WHERE handled_at IS NULL ORDER BY created, id")?;
        stmt.query_map([], |row| row.get(0))?.collect()
    }

    /// The newest `created` recorded, for catching up from there.
    pub fn newest_created(&self) -> rusqlite::Result<Option<i64>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row("SELECT MAX(created) FROM events", [], |row| row.get(0))
    }

    /// Applies one recorded event to the tables and marks it handled, in one
    /// transaction. Returns the event type, or None when it was already handled.
    pub fn handle(&self, id: &str, now: i64) -> rusqlite::Result<Option<String>> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let row: Option<(String, String)> = tx
            .query_row(
                "SELECT type, body FROM events WHERE id = ?1 AND handled_at IS NULL",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((kind, body)) = row else {
            return Ok(None);
        };
        let event: Event = match serde_json::from_str(&body) {
            Ok(e) => e,
            Err(_) => Event { id: id.to_string(), kind: kind.clone(), created: 0, data: Value::Null },
        };
        apply(&tx, &event)?;
        tx.execute("UPDATE events SET handled_at = ?1 WHERE id = ?2", params![now, id])?;
        tx.commit()?;
        Ok(Some(kind))
    }

    /// The tracks published now, by room. Serve this from your own pages, behind your sign-in.
    pub fn live_tracks(&self) -> rusqlite::Result<Vec<LiveTrack>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT room, identity, source FROM live_tracks WHERE published = 1 ORDER BY room, identity, source",
        )?;
        stmt.query_map([], |r| Ok(LiveTrack { room: r.get(0)?, identity: r.get(1)?, source: r.get(2)? }))?
            .collect()
    }

    /// The rooms that started and have not finished.
    pub fn open_rooms(&self) -> rusqlite::Result<Vec<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT name FROM live_rooms WHERE finished IS NULL ORDER BY name")?;
        stmt.query_map([], |r| r.get(0))?.collect()
    }
}

/// What each type does to the tables. Deliveries are not ordered, so every
/// write is an upsert that keeps the newer state, and a finished room stays finished.
fn apply(tx: &rusqlite::Transaction<'_>, e: &Event) -> rusqlite::Result<()> {
    let d = &e.data;
    let room_sid = s(d, &["room", "sid"]);
    let room = s(d, &["room", "name"]);
    match e.kind.as_str() {
        "room.started" => {
            tx.execute(
                "INSERT INTO live_rooms (sid, name, started) VALUES (?1, ?2, ?3)
                 ON CONFLICT (sid) DO UPDATE SET started = excluded.started",
                params![room_sid, room, e.created],
            )?;
        }
        "room.finished" => {
            let minutes = d["usage"]["participantMinutes"].as_i64();
            tx.execute(
                "INSERT INTO live_rooms (sid, name, finished, participant_minutes) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (sid) DO UPDATE SET finished = excluded.finished,
                   participant_minutes = excluded.participant_minutes",
                params![room_sid, room, e.created, minutes],
            )?;
            // Nothing is published in a room that has finished.
            tx.execute("UPDATE live_tracks SET published = 0 WHERE room_sid = ?1", [room_sid])?;
        }
        "track.published" | "track.unpublished" => {
            let published = e.kind == "track.published";
            let finished: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM live_rooms WHERE sid = ?1 AND finished IS NOT NULL)",
                [room_sid],
                |r| r.get(0),
            )?;
            // The newer event wins; in the same second, unpublished wins.
            tx.execute(
                "INSERT INTO live_tracks (sid, room_sid, room, identity, source, published, changed)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (sid) DO UPDATE SET published = excluded.published, changed = excluded.changed
                 WHERE excluded.changed > live_tracks.changed
                    OR (excluded.changed = live_tracks.changed AND excluded.published = 0)",
                params![
                    s(d, &["track", "sid"]),
                    room_sid,
                    room,
                    s(d, &["participant", "identity"]),
                    s(d, &["track", "source"]),
                    published && !finished,
                    e.created
                ],
            )?;
        }
        // participant.*, moderation.*, usage.*, webhook.test and types added
        // later are recorded in events and need nothing more here.
        _ => {}
    }
    Ok(())
}
