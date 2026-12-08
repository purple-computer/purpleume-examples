"""What POST /token answers, without the HTTP part, so the tests can call it."""

import hashlib
import hmac
import json
import os

from purpleume_token import ROOM_RE, key_id_from_secret, mint_token


def _same_passcode(given, expected):
    # Hashing first makes both sides the same length.
    a = hashlib.sha256(given.encode("utf-8")).digest()
    b = hashlib.sha256(expected.encode("utf-8")).digest()
    return hmac.compare_digest(a, b)


def issue(body, secret, passcode):
    """body: the request body as text. Returns (status, dict)."""
    if not passcode or len(passcode) < 12:
        return 500, {"error": "Set ROOM_PASSCODE to at least 12 characters"}
    try:
        key_id_from_secret(secret)
    except ValueError:
        return 500, {"error": "Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)"}
    try:
        req = json.loads(body)
    except ValueError:
        req = None
    if not isinstance(req, dict) or not isinstance(req.get("passcode"), str) or not isinstance(req.get("room"), str):
        return 400, {"error": "Send JSON with room and passcode"}
    # Who: whoever knows the passcode. Replace this with your own sign-in.
    if not _same_passcode(req["passcode"], passcode):
        return 401, {"error": "Wrong passcode"}
    # Which room: any valid name. Decide this from your own data in your application.
    if not ROOM_RE.fullmatch(req["room"]):
        return 400, {"error": "room must be 1-128 characters of A-Z a-z 0-9 _ . : -"}
    # The server picks the identity, so nobody can join as someone else.
    identity = "guest-" + os.urandom(4).hex()
    token = mint_token(secret, req["room"], identity, ttl=600)
    return 200, {"token": token, "identity": identity, "room": req["room"]}
