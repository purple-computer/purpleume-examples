import json
import os
from pathlib import Path

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["ADMIN_PASSCODE"] = "admin-passcode-123"

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError as BadPreset
from purpleume import ModerationSettings

import app
import settings

client = TestClient(app.app)
ADMIN = {"authorization": "Bearer admin-passcode-123"}

# A project that never changed anything: the API leaves out the categories.
UNTOUCHED = {
    "enabled": False,
    "actions": {},
    "thresholds": {},
    "failMode": "open",
    "allowTokenOverride": False,
    "allowRemoteProcessing": True,
    "mode": "auto",
}


class FakeModeration:
    def __init__(self, live):
        self.live = ModerationSettings.from_dict(live)
        self.patches = []

    def get_settings(self):
        return self.live

    def update_settings(self, **kwargs):
        sent = {k: v for k, v in kwargs.items() if v is not None}
        self.patches.append(sent)
        raw = dict(self.live.raw)
        for key, name in [("enabled", "enabled"), ("sources", "sources"), ("fail_mode", "failMode"), ("mode", "mode")]:
            if key in sent:
                raw[name] = sent[key]
        for key in ("actions", "thresholds"):
            if key in sent:
                raw[key] = {**raw.get(key, {}), **sent[key]}
        self.live = ModerationSettings.from_dict(raw)
        return self.live


class FakeClient:
    def __init__(self, live):
        self.moderation = FakeModeration(live)


@pytest.fixture
def fake(monkeypatch):
    fake = FakeClient(UNTOUCHED)
    monkeypatch.setattr(app, "client", lambda: fake)
    monkeypatch.setattr(settings, "client", lambda: fake)
    return fake


@pytest.fixture
def logged(monkeypatch):
    lines = []
    monkeypatch.setattr(app, "audit", lambda **fields: lines.append(fields))
    monkeypatch.setattr(settings, "audit", lambda **fields: lines.append(fields))
    return lines


def test_healthz():
    assert client.get("/healthz").status_code == 200


def test_the_shipped_presets_are_valid():
    for name in app.preset_names():
        app.load_preset(app.PRESETS / f"{name}.json")
    assert app.preset_names() == ["standard", "strict"]


@pytest.mark.parametrize(
    "text",
    [
        '{"actions": {"sexual": "ban"}}',  # not an action
        '{"actions": {"nudity": "block"}}',  # not a category
        '{"thresholds": {"violence": 0.3}}',  # below 0.5
        '{"enable": true}',  # a typo of enabled
        '{"mode": "always"}',
    ],
)
def test_a_mistake_in_a_preset_fails_before_any_request(tmp_path, text):
    path = tmp_path / "bad.json"
    path.write_text(text)
    with pytest.raises(BadPreset):
        app.load_preset(path)


def test_untouched_categories_read_as_the_defaults():
    preset = app.as_preset(ModerationSettings.from_dict(UNTOUCHED))
    assert preset.actions == {"sexual": "notify", "violence": "notify", "dangerous": "notify"}
    assert preset.thresholds == {"sexual": 0.8, "violence": 0.8, "dangerous": 0.8}
    assert preset.sources == ["camera", "screen"]


def test_changes_sends_only_what_differs():
    live = ModerationSettings.from_dict({**UNTOUCHED, "enabled": True, "actions": {"sexual": "block"}})
    want = app.Preset(enabled=True, actions={"sexual": "block", "violence": "blur"}, thresholds={"violence": 0.8}, mode="auto")
    assert app.changes(live, want) == {"actions": {"violence": "blur"}}


def test_every_route_needs_the_passcode(fake):
    assert client.get("/api/settings").status_code == 401
    assert client.get("/api/presets/strict/changes").status_code == 401
    assert client.post("/api/presets/strict/apply", headers={"authorization": "Bearer wrong-passcode"}).status_code == 401
    assert fake.moderation.patches == []


def test_preview_then_apply_a_preset(fake, logged):
    res = client.get("/api/presets/strict/changes", headers=ADMIN)
    assert res.json()["changes"] == {
        "enabled": True,
        "failMode": "closed",
        "actions": {"sexual": "block", "violence": "blur", "dangerous": "blur"},
        "thresholds": {"sexual": 0.7, "violence": 0.75, "dangerous": 0.75},
    }
    assert fake.moderation.patches == []  # a preview changes nothing

    res = client.post("/api/presets/strict/apply", headers=ADMIN)
    assert res.json()["settings"]["actions"]["sexual"] == "block"
    assert fake.moderation.patches == [
        {
            "enabled": True,
            "fail_mode": "closed",
            "actions": {"sexual": "block", "violence": "blur", "dangerous": "blur"},
            "thresholds": {"sexual": 0.7, "violence": 0.75, "dangerous": 0.75},
        }
    ]
    assert logged[0]["preset"] == "strict"

    # Applying it again finds nothing to change and sends nothing.
    assert client.post("/api/presets/strict/apply", headers=ADMIN).json()["changes"] == {}
    assert len(fake.moderation.patches) == 1


def test_an_unknown_preset(fake):
    assert client.get("/api/presets/../app/changes", headers=ADMIN).status_code == 404
    assert client.post("/api/presets/loose/apply", headers=ADMIN).status_code == 404


def test_cli_show_diff_and_apply(fake, logged, capsys, tmp_path):
    assert settings.main(["show"]) == 0
    shown = json.loads(capsys.readouterr().out)
    assert shown["enabled"] is False
    saved = tmp_path / "before.json"
    saved.write_text(json.dumps(shown))

    strict = str(Path(app.PRESETS) / "strict.json")
    assert settings.main(["diff", strict]) == 0
    assert '"failMode": "closed"' in capsys.readouterr().out
    assert fake.moderation.patches == []
    assert settings.main(["apply", strict]) == 0
    assert len(fake.moderation.patches) == 1

    # The saved file puts everything back.
    assert settings.main(["apply", str(saved)]) == 0
    assert app.as_preset(fake.moderation.live) == app.load_preset(saved)


def test_cli_needs_a_preset_for_diff(fake):
    with pytest.raises(SystemExit):
        settings.main(["diff"])
