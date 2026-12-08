import base64
import json
import pathlib
import unittest

from issue import issue
from purpleume_token import (
    header_json, key_id_from_secret, key_material, mint_token, payload_json,
    public_key, sign_claims, signing_seed,
)

TESTDATA = pathlib.Path(__file__).resolve().parent.parent / "testdata"
VECTORS = []
for f in ("token_vectors.json", "extra_token_vectors.json"):
    VECTORS += json.loads((TESTDATA / f).read_text(encoding="utf-8"))["vectors"]
SECRET = VECTORS[0]["secret"]


def claims_of(token):
    part = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


class VectorTest(unittest.TestCase):
    def test_vectors(self):
        for v in VECTORS:
            with self.subTest(v["name"]):
                self.assertEqual(key_id_from_secret(v["secret"]), v["claims"]["iss"])
                if "keyMaterialHex" in v:
                    self.assertEqual(key_material(v["secret"]).hex(), v["keyMaterialHex"])
                    self.assertEqual(signing_seed(v["secret"]).hex(), v["ed25519SeedHex"])
                    self.assertEqual(public_key(v["secret"]), v["publicKey"])
                    self.assertEqual(header_json(v["claims"]["iss"]), v["headerJson"])
                self.assertEqual(payload_json(v["claims"]), v["payloadJson"])
                self.assertEqual(sign_claims(v["secret"], v["claims"]), v["token"])


class MintTest(unittest.TestCase):
    def test_times_and_region(self):
        c = claims_of(mint_token(SECRET, "standup", "user-42", now=1794700800))
        self.assertEqual((c["iat"], c["exp"], c["region"]), (1794700800, 1794700800 + 600, "global"))

    def test_refuses_bad_input(self):
        with self.assertRaises(ValueError):
            mint_token("pum_sk_nope", "a", "b")
        with self.assertRaises(ValueError):
            mint_token(SECRET, "no spaces", "b")
        with self.assertRaises(ValueError):
            mint_token(SECRET, "a", "b", ttl=30)


PASSCODE = "correct horse battery"


class IssueTest(unittest.TestCase):
    def test_needs_the_passcode(self):
        self.assertEqual(issue(json.dumps({"room": "standup", "passcode": "wrong passcode!"}), SECRET, PASSCODE)[0], 401)
        self.assertEqual(issue("not json", SECRET, PASSCODE)[0], 400)
        self.assertEqual(issue(json.dumps({"room": "bad room", "passcode": PASSCODE}), SECRET, PASSCODE)[0], 400)

    def test_server_chooses_the_identity(self):
        status, body = issue(json.dumps({"room": "standup", "passcode": PASSCODE, "identity": "admin"}), SECRET, PASSCODE)
        self.assertEqual(status, 200)
        c = claims_of(body["token"])
        self.assertEqual(c["room"], "standup")
        self.assertRegex(c["sub"], r"^guest-[0-9a-f]{8}$")
        self.assertEqual(c["sub"], body["identity"])

    def test_500_until_configured(self):
        self.assertEqual(issue("{}", "", PASSCODE)[0], 500)
        self.assertEqual(issue("{}", SECRET, "short")[0], 500)


if __name__ == "__main__":
    unittest.main()
