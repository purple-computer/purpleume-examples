// The events this receiver has accepted, in one SQLite file. The primary key
// on the event id is the de-duplication: a retried or resent delivery has the
// same id and cannot be inserted twice. Each row also keeps the body, so an
// event that was accepted but not handled yet (the process stopped) is
// handled after the restart.
using Microsoft.Data.Sqlite;

namespace WebhookReceiver;

public sealed record StoredEvent(string Id, string Type, string Body);

public sealed class EventStore
{
    private readonly string _connectionString;

    public EventStore(string path)
    {
        _connectionString = new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString();
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = """
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS webhook_events (
              id          TEXT PRIMARY KEY,
              type        TEXT NOT NULL,
              created     INTEGER,
              body        TEXT NOT NULL,
              received_at TEXT NOT NULL,
              handled_at  TEXT
            );
            """;
        cmd.ExecuteNonQuery();
    }

    private SqliteConnection Open()
    {
        var db = new SqliteConnection(_connectionString);
        db.Open();
        using var cmd = db.CreateCommand();
        // Two requests can write at the same moment; wait for the lock instead of failing.
        cmd.CommandText = "PRAGMA busy_timeout = 5000;";
        cmd.ExecuteNonQuery();
        return db;
    }

    /// <summary>Records the event. False when its id was recorded before: a repeat.</summary>
    public bool TryAdd(string id, string type, long? created, string body)
    {
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = """
            INSERT INTO webhook_events (id, type, created, body, received_at)
            VALUES ($id, $type, $created, $body, $now)
            ON CONFLICT (id) DO NOTHING;
            """;
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$type", type);
        cmd.Parameters.AddWithValue("$created", (object?)created ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$body", body);
        cmd.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        return cmd.ExecuteNonQuery() == 1;
    }

    public void MarkHandled(string id)
    {
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "UPDATE webhook_events SET handled_at = $now WHERE id = $id;";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$now", DateTimeOffset.UtcNow.ToString("O"));
        cmd.ExecuteNonQuery();
    }

    /// <summary>Accepted but not handled yet, oldest first.</summary>
    public List<StoredEvent> Unhandled()
    {
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT id, type, body FROM webhook_events WHERE handled_at IS NULL ORDER BY received_at;";
        using var reader = cmd.ExecuteReader();
        var list = new List<StoredEvent>();
        while (reader.Read()) list.Add(new StoredEvent(reader.GetString(0), reader.GetString(1), reader.GetString(2)));
        return list;
    }

    public bool IsHandled(string id)
    {
        using var db = Open();
        using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT handled_at IS NOT NULL FROM webhook_events WHERE id = $id;";
        cmd.Parameters.AddWithValue("$id", id);
        return cmd.ExecuteScalar() is long v && v == 1;
    }
}
