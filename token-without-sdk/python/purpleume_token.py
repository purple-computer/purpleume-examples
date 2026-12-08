"""Signs a purpleUMe connection token with the `cryptography` package only.

The same steps, in the same order, are in every folder of this example.
"""

import base64
import hashlib
import hmac
import os
import re
import time

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

# pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
SECRET_RE = re.compile(r"^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$")
ROOM_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
IDENTITY_RE = re.compile(r"^[A-Za-z0-9_.:@-]{1,128}$")


def key_id_from_secret(secret):
    """Step 1: the API key id, which goes in the header (kid) and in iss."""
    m = SECRET_RE.fullmatch(secret or "")
    if not m:
        raise ValueError("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
    return "key_" + m.group(1)


def key_material(secret):
    return hmac.new(secret.encode("utf-8"), b"rtc-token-v1", hashlib.sha256).digest()


def signing_seed(secret):
    """Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1")."""
    return hmac.new(key_material(secret), b"rtc-token-ed25519-v1", hashlib.sha256).digest()


def public_key(secret):
    """The public key the media servers hold, base64url. Only for comparing with the test vectors."""
    key = Ed25519PrivateKey.from_private_bytes(signing_seed(secret)).public_key()
    return b64url(key.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw))


_SHORT = {'"': '\\"', "\\": "\\\\", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r"}


def json_string(s):
    """Step 3: JSON written by hand, so that the bytes are the same in every language.

    Short escapes for " \\ and \\b \\t \\n \\f \\r; other control characters and
    U+2028, U+2029 as a backslash, u and 4 lowercase hex digits; everything
    else as it is (UTF-8).
    """
    out = []
    for ch in s:
        c = ord(ch)
        if ch in _SHORT:
            out.append(_SHORT[ch])
        elif c < 0x20 or c in (0x2028, 0x2029):
            out.append("\\u%04x" % c)
        else:
            out.append(ch)
    return '"' + "".join(out) + '"'


def _bool(b):
    return "true" if b else "false"


def payload_json(c):
    """Members in this order, optional ones only when set:
    iss aud sub jti iat nbf exp room region name metadata
    grants{publish subscribe sources message} moderation maxResolution moderationMode
    """
    parts = [
        '"iss":' + json_string(c["iss"]),
        '"aud":' + json_string(c["aud"]),
        '"sub":' + json_string(c["sub"]),
        '"jti":' + json_string(c["jti"]),
        '"iat":%d' % c["iat"],
        '"nbf":%d' % c["nbf"],
        '"exp":%d' % c["exp"],
        '"room":' + json_string(c["room"]),
        '"region":' + json_string(c["region"]),
    ]
    if c.get("name"):
        parts.append('"name":' + json_string(c["name"]))
    if c.get("metadata"):
        parts.append('"metadata":' + json_string(c["metadata"]))
    grants = c.get("grants")
    if grants is not None:
        g = []
        if isinstance(grants.get("publish"), bool):
            g.append('"publish":' + _bool(grants["publish"]))
        if isinstance(grants.get("subscribe"), bool):
            g.append('"subscribe":' + _bool(grants["subscribe"]))
        if grants.get("sources") is not None:
            # An empty list is kept: it means nothing may be published.
            g.append('"sources":[' + ",".join(json_string(s) for s in grants["sources"]) + "]")
        if isinstance(grants.get("message"), bool):
            g.append('"message":' + _bool(grants["message"]))
        parts.append('"grants":{' + ",".join(g) + "}")
    if isinstance(c.get("moderation"), bool):
        parts.append('"moderation":' + _bool(c["moderation"]))
    if c.get("maxResolution"):
        parts.append('"maxResolution":' + json_string(c["maxResolution"]))
    if c.get("moderationMode"):
        parts.append('"moderationMode":' + json_string(c["moderationMode"]))
    return "{" + ",".join(parts) + "}"


def header_json(key_id):
    return '{"alg":"EdDSA","typ":"JWT","kid":' + json_string(key_id) + "}"


def b64url(data):
    if isinstance(data, str):
        data = data.encode("utf-8")
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def sign_claims(secret, claims):
    """Step 4: base64url(header).base64url(payload), signed with Ed25519."""
    key_id = key_id_from_secret(secret)
    claims = {**claims, "iss": key_id, "aud": "rtc"}
    signing_input = b64url(header_json(key_id)) + "." + b64url(payload_json(claims))
    key = Ed25519PrivateKey.from_private_bytes(signing_seed(secret))
    return signing_input + "." + b64url(key.sign(signing_input.encode("ascii")))


def mint_token(secret, room, identity, ttl=600, region="global", now=None, **optional):
    """A token for one participant in one room, valid for ttl seconds (60 to 86400).

    optional: name, metadata, grants, maxResolution.
    """
    if not ROOM_RE.fullmatch(room or ""):
        raise ValueError("room must be 1-128 characters of A-Z a-z 0-9 _ . : -")
    if not IDENTITY_RE.fullmatch(identity or ""):
        raise ValueError("identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -")
    if not isinstance(ttl, int) or not 60 <= ttl <= 86400:
        raise ValueError("ttl must be 60 to 86400 seconds")
    iat = int(time.time() if now is None else now)
    return sign_claims(secret, {
        "sub": identity,
        "jti": os.urandom(16).hex(),
        "iat": iat,
        "nbf": iat,
        "exp": iat + ttl,
        "room": room,
        "region": region,
        **optional,
    })
