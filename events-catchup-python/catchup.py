"""Catch up on purpleUMe events that the webhook endpoint missed.

    python catchup.py                    catch up from where the last run stopped
    python catchup.py --since 2026-12-01T00:00:00Z

Reads GET /v1/events page by page, oldest first, and runs every event whose id
is not in the store through the same handler as the webhook endpoint in
app.py. The first run reads the last 24 hours.
"""

from __future__ import annotations

import argparse
import json
import datetime as dt
import logging
import os
import sys
import time
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from dotenv import load_dotenv
from purpleume import Client, Event

from handlers import handle_event
from store import open_store

RETENTION = 30 * 24 * 3600 - 60  # events are kept for 30 days
FIRST_RUN = 24 * 3600  # how far back the very first run reads
LOOKBACK = 600  # seconds before the newest event read where the next run starts


@dataclass
class Result:
    since: int
    pages: int = 0
    listed: int = 0
    handled: int = 0
    by_type: Counter = field(default_factory=Counter)

    def summary(self) -> dict:
        return {
            "since": dt.datetime.fromtimestamp(self.since, tz=dt.timezone.utc).isoformat(),
            "pages": self.pages,
            "listed": self.listed,
            "handled": self.handled,
            "alreadyHandled": self.listed - self.handled,
            "handledByType": dict(sorted(self.by_type.items())),
        }


def start_time(store: Any, now: float, lookback: int = LOOKBACK) -> int:
    """Where the next run starts: the look-back before the newest event read,
    or FIRST_RUN before now when none has been read; never older than the
    events purpleUMe keeps."""
    position = store.position()
    since = position - lookback if position else int(now) - FIRST_RUN
    return max(since, int(now) - RETENTION)


def handle_once(store: Any, event: Event, source: str, handle: Optional[Callable[[Event, str], None]] = None) -> bool:
    """The one way into the handlers, for webhooks and for the catch-up."""
    run = handle or handle_event
    return store.handle_once(event.id, event.created, lambda: run(event, source))


# purpleume:excerpt start
def catch_up(client: Client, store: Any, since: Optional[int] = None, handle: Optional[Callable[[Event, str], None]] = None,
             now: Optional[float] = None) -> Result:
    """Reads every event created at or after since, page by page, and handles
    the ones not handled yet, in the order the API returns them."""
    now = time.time() if now is None else now
    result = Result(since=start_time(store, now) if since is None else since)
    since_at = dt.datetime.fromtimestamp(result.since, tz=dt.timezone.utc)  # the SDK takes an aware datetime
    cursor: Optional[str] = None
    while True:
        # Oldest first. next_cursor is None on the last page; within this run,
        # the cursor of each page leads to the next one.
        page = client.events.list(since=since_at, cursor=cursor, limit=200)
        result.pages += 1
        for event in page.data:
            result.listed += 1
            if handle_once(store, event, "catch-up", handle):
                result.handled += 1
                result.by_type[event.type] += 1
            # Read and handled, now or before: the next run can start after it.
            store.advance(event.created)
        if page.next_cursor is None:
            break
        cursor = page.next_cursor
    # Ids older than the next start are never asked for again.
    store.forget(start_time(store, now) - LOOKBACK)
    return result
# purpleume:excerpt end


def parse_since(value: str) -> int:
    try:
        return int(dt.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())
    except ValueError:
        raise argparse.ArgumentTypeError("--since is a time like 2026-12-01T00:00:00Z") from None


def main(argv: Optional[list] = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", stream=sys.stdout)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--since", type=parse_since, help="read events created at or after this time instead of the saved position")
    args = parser.parse_args(argv)
    secret = os.environ.get("PURPLEUME_API_SECRET", "")
    if not secret:
        print("Set PURPLEUME_API_SECRET (see .env.example)", file=sys.stderr)
        return 1
    with Client(secret) as client:
        result = catch_up(client, open_store(dict(os.environ)), since=args.since)
    logging.info("catch-up %s", json.dumps(result.summary()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
