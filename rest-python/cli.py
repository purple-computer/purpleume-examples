# The same REST calls as the console, from a terminal:
#
#   python cli.py rooms
#   python cli.py participants standup
#   python cli.py mute standup alice            (--unmute to lift it)
#   python cli.py remove standup alice --ban
#   python cli.py message standup "We close in five minutes"
#   python cli.py close standup
#
# It reads PURPLEUME_API_SECRET from the environment or from .env.
import argparse
import os
import sys
from pathlib import Path
from typing import Callable, Optional

from dotenv import load_dotenv
from purpleume import Client, NotFoundError, PurpleumeError


def run(args: argparse.Namespace, client: Client, out: Callable[[str], None]) -> None:
    if args.command == "rooms":
        for r in client.rooms.list_all():
            out(f"{r.name}\t{r.participant_count} in the room\tsince {r.created_at:%Y-%m-%d %H:%M} UTC")
    elif args.command == "participants":
        for p in client.participants.list_all(args.room):
            tracks = ", ".join(t.source + (" (muted)" if t.muted else "") for t in p.tracks)
            out(f"{p.identity}\t{p.name or ''}\t{tracks}")
    elif args.command == "remove":
        client.participants.remove(args.room, args.identity, ban=args.ban)
        out(f"Removed {args.identity}" + (" and banned them from this room" if args.ban else ""))
    elif args.command == "mute":
        client.participants.mute(args.room, args.identity, muted=not args.unmute, sources=[args.source])
        out(f"{'Unmuted' if args.unmute else 'Muted'} {args.identity}'s {args.source}")
    elif args.command == "message":
        client.rooms.send_message(args.room, args.text, topic=args.topic)
        out("Sent")
    elif args.command == "close":
        client.rooms.close(args.room)
        out(f"Closed {args.room}")


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Rooms and participants of a purpleUMe project.")
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("rooms", help="the rooms that are open now")
    sub.add_parser("participants", help="who is in a room").add_argument("room")
    remove = sub.add_parser("remove", help="disconnect a participant")
    remove.add_argument("room")
    remove.add_argument("identity")
    remove.add_argument("--ban", action="store_true", help="also refuse them in this room until their tokens expire")
    mute = sub.add_parser("mute", help="mute a participant's track until the room closes")
    mute.add_argument("room")
    mute.add_argument("identity")
    mute.add_argument("--source", default="microphone", choices=["microphone", "camera", "screen"])
    mute.add_argument("--unmute", action="store_true")
    message = sub.add_parser("message", help="send a message to everyone in a room")
    message.add_argument("room")
    message.add_argument("text")
    message.add_argument("--topic", default="announcements")
    sub.add_parser("close", help="close a room: everyone is disconnected").add_argument("room")
    return p


def main(argv: list[str], client: Optional[Client] = None) -> int:
    load_dotenv(Path(__file__).parent / ".env")
    args = parser().parse_args(argv)
    if client is None:
        secret = os.environ.get("PURPLEUME_API_SECRET", "").strip()
        if not secret:
            print("Set PURPLEUME_API_SECRET (see .env.example)", file=sys.stderr)
            return 2
        client = Client(secret, timeout=10)
    try:
        run(args, client, print)
    except NotFoundError:
        print("not_found: nobody is in that room, or that participant left", file=sys.stderr)
        return 1
    except PurpleumeError as err:
        print(f"{err.code}: {err.message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
