# frozen_string_literal: true

require "json"
require "sqlite3"

# The SQLite file: every event once (its id is the primary key), and the
# attendance the events fill in: one row per room session, one per
# participant session.
class EventStore
  SCHEMA = <<~SQL
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      created INTEGER NOT NULL,
      body TEXT NOT NULL,
      handled_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS room_sessions (
      sid TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      started INTEGER,
      finished INTEGER,
      participant_minutes INTEGER
    );
    CREATE TABLE IF NOT EXISTS attendance (
      sid TEXT PRIMARY KEY,
      room_sid TEXT NOT NULL,
      room TEXT NOT NULL,
      identity TEXT NOT NULL,
      name TEXT,
      joined INTEGER,
      left_at INTEGER,
      reason TEXT,
      duration_seconds INTEGER
    );
  SQL

  def initialize(path)
    @db = SQLite3::Database.new(path)
    @db.busy_timeout = 5000
    @db.execute("PRAGMA journal_mode = WAL") unless path == ":memory:"
    @db.execute_batch(SCHEMA)
    @lock = Mutex.new
  end

  # Records the event. false: its id was recorded before (a retry or a
  # resend), so it must not be handled again.
  def record(event, body)
    @lock.synchronize do
      @db.execute(
        "INSERT INTO events (id, type, created, body) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
        [event.fetch("id"), event.fetch("type"), Integer(event.fetch("created")), body]
      )
      @db.changes == 1
    end
  end

  # Ids recorded but not handled: the worker had not reached them when the
  # process stopped. They are queued again at the next start.
  def unhandled
    @lock.synchronize { @db.execute("SELECT id FROM events WHERE handled_at IS NULL ORDER BY created, id").flatten }
  end

  def newest_created
    @lock.synchronize { @db.get_first_value("SELECT MAX(created) FROM events") }
  end

  # Applies one recorded event and marks it handled, in one transaction.
  # Returns its type, or nil when it was handled before.
  def handle(id, now: Time.now.to_i)
    @lock.synchronize do
      type = nil
      @db.transaction do
        row = @db.get_first_row("SELECT type, body FROM events WHERE id = ? AND handled_at IS NULL", [id])
        if row
          apply(row[0], JSON.parse(row[1]))
          @db.execute("UPDATE events SET handled_at = ? WHERE id = ?", [now, id])
          type = row[0]
        end
      end
      type
    end
  end

  # Who was in a room, earliest first. Serve this from your own pages, behind your sign-in.
  def attendance(room)
    @lock.synchronize do
      @db.execute(<<~SQL, [room]).map { |r| %w[identity name joined left_at reason duration_seconds].zip(r).to_h }
        SELECT identity, name, joined, left_at, reason, duration_seconds
        FROM attendance WHERE room = ? ORDER BY joined, identity
      SQL
    end
  end

  def room_sessions(room)
    @lock.synchronize do
      @db.execute("SELECT sid, started, finished, participant_minutes FROM room_sessions WHERE name = ? ORDER BY started", [room])
         .map { |r| %w[sid started finished participant_minutes].zip(r).to_h }
    end
  end

  private

  # Deliveries are not ordered, so every write is an upsert that fills in its
  # own columns: participant.left can come before participant.joined.
  def apply(type, event)
    data = event["data"] || {}
    room = data["room"] || {}
    person = data["participant"] || {}
    at = event["created"]
    case type
    when "room.started"
      @db.execute(<<~SQL, [room["sid"], room["name"], at])
        INSERT INTO room_sessions (sid, name, started) VALUES (?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET started = excluded.started
      SQL
    when "room.finished"
      @db.execute(<<~SQL, [room["sid"], room["name"], at, data.dig("usage", "participantMinutes")])
        INSERT INTO room_sessions (sid, name, finished, participant_minutes) VALUES (?, ?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET finished = excluded.finished, participant_minutes = excluded.participant_minutes
      SQL
    when "participant.joined"
      @db.execute(<<~SQL, [person["sid"], room["sid"], room["name"], person["identity"], person["name"], at])
        INSERT INTO attendance (sid, room_sid, room, identity, name, joined) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET joined = excluded.joined, name = excluded.name
      SQL
    when "participant.left"
      @db.execute(<<~SQL, [person["sid"], room["sid"], room["name"], person["identity"], person["name"], at, data["reason"], data["durationSeconds"]])
        INSERT INTO attendance (sid, room_sid, room, identity, name, left_at, reason, duration_seconds) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (sid) DO UPDATE SET left_at = excluded.left_at, reason = excluded.reason,
          duration_seconds = excluded.duration_seconds
      SQL
    end
    # Every other type (track.*, moderation.*, usage.*, webhook.test, and types
    # added later) is recorded in events and needs nothing more here.
  end
end
