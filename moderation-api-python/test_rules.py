import pytest

from rules import authorized, incident_query, region_param, settings_patch


def test_authorized_wants_exactly_bearer_and_the_passcode():
    assert authorized("Bearer correct-horse-battery", "correct-horse-battery")
    assert not authorized("Bearer correct-horse-batter", "correct-horse-battery")
    assert not authorized("correct-horse-battery", "correct-horse-battery")
    assert not authorized("Basic correct-horse-battery", "correct-horse-battery")
    assert not authorized("Bearer ", "correct-horse-battery")
    assert not authorized(None, "correct-horse-battery")


def test_settings_patch_keeps_known_fields_as_keyword_arguments():
    body = {"enabled": True, "mode": "auto", "failMode": "closed", "actions": {"violence": "blur"}, "thresholds": {"dangerous": 0.9}, "sources": ["camera"], "allowExternalProcessing": False}
    assert settings_patch(body) == {
        "enabled": True, "mode": "auto", "fail_mode": "closed", "actions": {"violence": "blur"},
        "thresholds": {"dangerous": 0.9}, "sources": ["camera"], "allow_external_processing": False,
    }


@pytest.mark.parametrize("body", [
    None, [], "x", {},
    {"allowDistillation": True},
    {"enabled": "yes"}, {"enabled": 1},
    {"mode": "sometimes"}, {"failMode": "half"},
    {"actions": {}}, {"actions": {"hate": "block"}}, {"actions": {"sexual": "ban"}},
    {"thresholds": {"sexual": 0.49}}, {"thresholds": {"sexual": 1}}, {"thresholds": {"sexual": "0.9"}}, {"thresholds": {"sexual": True}},
    {"sources": ["microphone"]}, {"sources": ["camera", "camera"]}, {"sources": [{}]},
])
def test_settings_patch_refuses_everything_else(body):
    assert isinstance(settings_patch(body), str)


def test_incident_query_checks_the_filters():
    assert incident_query({}) == {"limit": 50}
    q = incident_query({"room": "a.b:c-d_e", "since": "2026-12-01", "limit": "200", "region": "global"})
    assert q["room"] == "a.b:c-d_e" and q["limit"] == 200 and q["region"] == "global"
    assert q["since"].isoformat() == "2026-12-01T00:00:00+00:00"
    for bad in [{"room": "a b"}, {"since": "yesterday"}, {"limit": "0"}, {"limit": "201"}, {"limit": "1.5"}, {"cursor": "x" * 513}, {"region": "NOT A REGION"}]:
        assert isinstance(incident_query(bad), str), bad


def test_region_param():
    assert region_param(None) is None
    assert region_param("") is None
    assert region_param("global") == "global"
    assert region_param("../x") is False
