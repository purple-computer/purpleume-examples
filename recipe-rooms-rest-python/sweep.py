# Close rooms that have run too long. Run it from cron, a scheduled job on
# your host, or GitHub Actions, with PURPLEUME_API_SECRET in the environment:
#
#   python sweep.py --prefix class- --older-than 120          # print only
#   python sweep.py --prefix class- --older-than 120 --apply  # close them
import argparse
import datetime as dt
import sys

from app import ConfigError, client, close_room, stale_rooms


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Close purpleUMe rooms that started too long ago.")
    parser.add_argument("--prefix", required=True, help="only rooms whose name starts with this, for example class-")
    parser.add_argument("--older-than", type=int, required=True, metavar="MINUTES", help="started more than this many minutes ago")
    parser.add_argument("--apply", action="store_true", help="close them; without it, only print them")
    args = parser.parse_args(argv)
    if not args.prefix or args.older_than < 1:
        parser.error("--prefix must not be empty and --older-than must be 1 or more")

    try:
        rooms = list(client().rooms.list_all())
    except ConfigError as err:
        print(err, file=sys.stderr)
        return 2
    now = dt.datetime.now(dt.timezone.utc)
    for room in stale_rooms(rooms, older_than=dt.timedelta(minutes=args.older_than), prefix=args.prefix, now=now):
        minutes = int((now - room.created_at).total_seconds() // 60)
        if not args.apply:
            print(f"would close {room.name} ({room.participant_count} in it, {minutes} min)")
        elif close_room(room.name, actor="sweep"):
            print(f"closed {room.name} ({room.participant_count} in it, {minutes} min)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
