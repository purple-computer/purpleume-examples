# The moderation settings from a terminal or CI, with the same code as the page:
#
#   python settings.py show                        # the live settings, as a preset file
#   python settings.py diff presets/strict.json    # what apply would change
#   python settings.py apply presets/strict.json   # change it
#
# In CI: run diff on pull requests so reviewers see the change, and apply on
# the main branch, with PURPLEUME_API_SECRET from the CI's secrets.
import argparse
import json
import sys
from pathlib import Path

from pydantic import ValidationError as BadPreset

from app import ConfigError, apply_changes, as_preset, audit, changes, client, load_preset


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Read and change purpleUMe moderation settings.")
    parser.add_argument("command", choices=["show", "diff", "apply"])
    parser.add_argument("preset", nargs="?", type=Path, help="a preset file, for diff and apply")
    args = parser.parse_args(argv)
    if args.command != "show" and args.preset is None:
        parser.error(f"{args.command} needs a preset file")

    try:
        want = load_preset(args.preset) if args.preset else None
        live = client().moderation.get_settings()
    except (BadPreset, OSError, ConfigError) as err:
        print(err, file=sys.stderr)
        return 2

    if args.command == "show":
        print(json.dumps(as_preset(live).model_dump(), indent=2))
        return 0
    diff = changes(live, want)
    print(json.dumps(diff, indent=2) if diff else "No changes.")
    if args.command == "apply" and diff:
        apply_changes(diff)
        audit(action="moderation_settings", preset=str(args.preset), changes=diff, actor="settings.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
