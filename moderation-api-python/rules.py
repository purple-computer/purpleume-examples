# Checks of what a caller sends, without any I/O, so that they can be tested.
# The server passes on to purpleUMe only what these allow.
from __future__ import annotations

import hashlib
import hmac
from datetime import datetime, timezone
from typing import Any, Mapping, Optional, Union

from purpleume import ValidationError
from purpleume.token import validate_identity, validate_region, validate_room

CATEGORIES = ("sexual", "violence", "dangerous")
ACTIONS = ("notify", "blur", "block", "disconnect")

# The JSON names of PATCH /v1/moderation/settings and the keyword arguments of
# Client.moderation.update_settings. allowDistillation is left out on purpose:
# it is not offered on customer traffic yet (see the moderation docs).
BOOLEANS = {
    "enabled": "enabled",
    "allowTokenOverride": "allow_token_override",
    "allowRemoteProcessing": "allow_remote_processing",
    "allowExternalProcessing": "allow_external_processing",
}
KNOWN = set(BOOLEANS) | {"mode", "failMode", "actions", "thresholds", "sources"}


def authorized(header: Optional[str], passcode: str) -> bool:
    """True when the Authorization header is "Bearer <passcode>".

    Compares digests, so that the time taken says nothing about the passcode.
    """
    if not header or not header.startswith("Bearer ") or len(header) == len("Bearer "):
        return False
    given = hashlib.sha256(header[len("Bearer ") :].encode()).digest()
    return hmac.compare_digest(given, hashlib.sha256(passcode.encode()).digest())


def valid_room(s: str) -> bool:
    return _ok(validate_room, s)


def valid_identity(s: str) -> bool:
    return _ok(validate_identity, s)


def region_param(v: Optional[str]) -> Union[str, None, bool]:
    """A region from the query: None for the project's default, False when invalid."""
    if not v:
        return None
    return v if _ok(validate_region, v) else False


def incident_query(params: Mapping[str, str]) -> Union[dict[str, Any], str]:
    """The query of GET /moderation/incidents as keyword arguments of
    Client.moderation.list_incidents, or an error message."""
    q: dict[str, Any] = {"limit": 50}
    room = params.get("room")
    if room:
        if not valid_room(room):
            return "room: that is not a room name."
        q["room"] = room
    since = params.get("since")
    if since:
        try:
            t = datetime.fromisoformat(since.replace("Z", "+00:00"))
        except ValueError:
            return "since: that is not a time (use ISO 8601, for example 2026-12-01T00:00:00Z)."
        q["since"] = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
    cursor = params.get("cursor")
    if cursor:
        if len(cursor) > 512:
            return "cursor: that is not a cursor."
        q["cursor"] = cursor
    limit = params.get("limit")
    if limit:
        if not limit.isdigit() or not 1 <= int(limit) <= 200:
            return "limit: a whole number from 1 to 200."
        q["limit"] = int(limit)
    region = region_param(params.get("region"))
    if region is False:
        return "region: that is not a region."
    if region:
        q["region"] = region
    return q


def settings_patch(body: Any) -> Union[dict[str, Any], str]:
    """Turns the body of PATCH /moderation/settings into keyword arguments of
    Client.moderation.update_settings: only known fields with valid values, or
    an error message, so that nothing half-checked is sent."""
    if not isinstance(body, dict):
        return "Send a JSON object."
    for key in body:
        if key not in KNOWN:
            return f"Unknown setting: {key}."
    patch: dict[str, Any] = {}
    for key, arg in BOOLEANS.items():
        if key in body:
            if not isinstance(body[key], bool):
                return f"{key} must be true or false."
            patch[arg] = body[key]
    if "mode" in body:
        if body["mode"] not in ("auto", "fixed"):
            return "mode must be auto or fixed."
        patch["mode"] = body["mode"]
    if "failMode" in body:
        if body["failMode"] not in ("open", "closed"):
            return "failMode must be open or closed."
        patch["fail_mode"] = body["failMode"]
    if "actions" in body:
        actions = _per_category(body["actions"], lambda v: v in ACTIONS)
        if actions is None:
            return f"actions: for each of {', '.join(CATEGORIES)}, one of {', '.join(ACTIONS)}."
        patch["actions"] = actions
    if "thresholds" in body:
        thresholds = _per_category(
            body["thresholds"], lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and 0.5 <= v <= 0.99
        )
        if thresholds is None:
            return f"thresholds: for each of {', '.join(CATEGORIES)}, a number from 0.5 to 0.99."
        patch["thresholds"] = thresholds
    if "sources" in body:
        s = body["sources"]
        if not isinstance(s, list) or any(v not in ("camera", "screen") for v in s) or len(set(s)) != len(s):
            return "sources: a list of camera and screen."
        patch["sources"] = s
    if not patch:
        return "Nothing to change."
    return patch


def _per_category(v: Any, ok: Any) -> Optional[dict[str, Any]]:
    if not isinstance(v, dict) or not v:
        return None
    for k, value in v.items():
        if k not in CATEGORIES or not ok(value):
            return None
    return dict(v)


def _ok(validate: Any, s: str) -> bool:
    try:
        validate(s)
    except ValidationError:
        return False
    return True
