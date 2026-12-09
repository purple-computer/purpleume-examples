"""Where the catch-up keeps its position and the ids of the events handled.

SQLite (the standard library) on your computer or on a server with a disk;
Upstash Redis over its REST API on Vercel, whose functions keep no files.
Both answer the same four questions; handle_once() in catchup.py uses them.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import urllib.request
from typing import Any, Callable, List, Optional

# Ids are kept a little longer than purpleUMe keeps events (30 days).
KEEP_SECONDS = 31 * 24 * 3600


class SQLiteStore:
    """processed_events (id, created) and state (key, value) in one file.

    In your application, put these two tables into the database your handlers
    write to, and insert the id in the same transaction as the handler's
    changes: then a crash cannot leave one without the other.
    """

    def __init__(self, path: str) -> None:
        self._db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._lock = threading.Lock()
        with self._lock:
            self._db.execute("CREATE TABLE IF NOT EXISTS processed_events (id TEXT PRIMARY KEY, created INTEGER NOT NULL)")
            self._db.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value INTEGER NOT NULL)")

    def handle_once(self, event_id: str, created: int, handle: Callable[[], None]) -> bool:
        """Runs handle() unless the id is already there, then stores the id, in
        one transaction. Returns whether handle ran. If handle raises, nothing
        is stored and the event is tried again next time."""
        with self._lock:
            self._db.execute("BEGIN IMMEDIATE")
            try:
                if self._db.execute("SELECT 1 FROM processed_events WHERE id = ?", (event_id,)).fetchone():
                    self._db.execute("ROLLBACK")
                    return False
                handle()
                self._db.execute("INSERT INTO processed_events (id, created) VALUES (?, ?)", (event_id, created))
                self._db.execute("COMMIT")
                return True
            except BaseException:
                self._db.execute("ROLLBACK")
                raise

    def position(self) -> int:
        with self._lock:
            row = self._db.execute("SELECT value FROM state WHERE key = 'caught_up'").fetchone()
        return int(row[0]) if row else 0

    def advance(self, created: int) -> None:
        """Moves the position forward to created, never back."""
        with self._lock:
            self._db.execute(
                "INSERT INTO state (key, value) VALUES ('caught_up', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)",
                (created,),
            )

    def forget(self, before: int) -> None:
        with self._lock:
            self._db.execute("DELETE FROM processed_events WHERE created < ?", (before,))

    def count(self) -> int:
        with self._lock:
            return int(self._db.execute("SELECT COUNT(*) FROM processed_events").fetchone()[0])


Send = Callable[[List[Any]], Any]


def upstash_sender(url: str, token: str) -> Send:
    """Sends one Redis command to the Upstash REST API and returns its result."""

    def send(command: List[Any]) -> Any:
        req = urllib.request.Request(
            url.rstrip("/"),
            data=json.dumps(command).encode(),
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as res:
            body = json.loads(res.read())
        if "error" in body:
            raise RuntimeError("upstash: %s" % body["error"])
        return body.get("result")

    return send


class UpstashStore:
    """The same in Redis: a key per handled event that expires after 31 days,
    and the position. Redis and your database are two places, so a crash
    between the handler and the SET can run that handler again: make the
    handlers safe to run twice."""

    def __init__(self, send: Send, prefix: str = "events-catchup:") -> None:
        self._send, self._p = send, prefix

    def handle_once(self, event_id: str, created: int, handle: Callable[[], None]) -> bool:
        if self._send(["EXISTS", self._p + "event:" + event_id]):
            return False
        handle()
        self._send(["SET", self._p + "event:" + event_id, str(created), "EX", str(KEEP_SECONDS)])
        return True

    def position(self) -> int:
        value = self._send(["GET", self._p + "caught_up"])
        return int(value) if value else 0

    def advance(self, created: int) -> None:
        if created > self.position():
            self._send(["SET", self._p + "caught_up", str(created)])

    def forget(self, before: int) -> None:
        pass  # the keys expire by themselves

    def count(self) -> Optional[int]:
        return None  # counting keys would mean scanning them


def open_store(env: dict) -> Any:
    url, token = env.get("UPSTASH_REDIS_REST_URL", ""), env.get("UPSTASH_REDIS_REST_TOKEN", "")
    if url and token:
        return UpstashStore(upstash_sender(url, token))
    if env.get("VERCEL"):
        # A function's files are gone after the request: the ids would be lost.
        raise RuntimeError("On Vercel, set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN")
    return SQLiteStore(env.get("DATABASE_PATH") or "events.db")
