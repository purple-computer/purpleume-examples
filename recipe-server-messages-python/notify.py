# Send a notice into a room from a script, a cron job or a queue worker:
#
#   python notify.py demo "The quiz starts in five minutes"
#   python notify.py demo "Your report is ready" --to ann
#
# The same call as the web route in app.py, without a web server: a worker
# that finishes a long task posts the result into the room it belongs to.
import argparse
import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from purpleume import Client, NotFoundError, PurpleumeError


def main(argv: list[str]) -> int:
    load_dotenv(Path(__file__).parent / ".env")
    parser = argparse.ArgumentParser(description="Send a notice into an open purpleUMe room.")
    parser.add_argument("room")
    parser.add_argument("text")
    parser.add_argument("--to", action="append", default=[], help="an identity; repeat for up to 16")
    args = parser.parse_args(argv)

    secret = os.environ.get("PURPLEUME_API_SECRET", "").strip()
    if not secret:
        print("Set PURPLEUME_API_SECRET (see .env.example)", file=sys.stderr)
        return 2
    client = Client(secret)
    payload = json.dumps({"text": args.text, "private": bool(args.to)})
    try:
        client.rooms.send_message(args.room, payload, topic="notice", to=args.to or None)
    except NotFoundError:
        print(f"Nobody to send to in {args.room}: the room is empty, or they left", file=sys.stderr)
        return 1
    except PurpleumeError as err:
        print(f"{err.code}: {err.message}", file=sys.stderr)
        return 1
    print(f"Sent to {', '.join(args.to) if args.to else 'everyone'} in {args.room}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
