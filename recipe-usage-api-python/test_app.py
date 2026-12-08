import datetime as dt
import os

# Made-up values in the right format: these tests never call purpleUMe.
os.environ["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
os.environ["ADMIN_PASSCODE"] = "admin-passcode-123"

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from purpleume import UsageReport

import app

client = TestClient(app.app)
ADMIN = {"authorization": "Bearer admin-passcode-123"}

# The shape GET /v1/usage answers with, parsed by the SDK as in production.
REPORT = UsageReport.from_dict(
    {
        "from": "2026-12-01",
        "to": "2026-12-02",
        "granularity": "day",
        "data": [
            {"period": "2026-12-01", "participantMinutes": 120, "moderationMinutes": 30},
            {"period": "2026-12-02", "participantMinutes": 45, "moderationMinutes": 0},
        ],
        "totals": {"participantMinutes": 165, "moderationMinutes": 30},
        "freeTier": {
            "periodStart": "2026-11-20T00:00:00Z",
            "periodEnd": "2026-12-20T00:00:00Z",
            "usedUsd": "0.50",
            "allowanceUsd": "100.00",
            "baseAllowanceUsd": "50.00",
            "alphaCreditUsd": "50.00",
            "allowanceExceeded": False,
            "billableUsd": "0.00",
            "plan": "free",
        },
    }
)


class FakeUsage:
    def __init__(self):
        self.calls = []

    def get(self, *, from_date, to_date, granularity=None):
        self.calls.append((from_date, to_date, granularity))
        return REPORT


class FakeClient:
    def __init__(self):
        self.usage = FakeUsage()


@pytest.fixture
def fake(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(app, "client", lambda: fake)
    return fake


def test_healthz():
    assert client.get("/healthz").status_code == 200


def test_usage_needs_the_passcode(fake):
    assert client.get("/api/usage").status_code == 401
    assert client.get("/api/usage.csv", headers={"authorization": "Bearer wrong-passcode"}).status_code == 401
    assert fake.usage.calls == []


def test_usage_returns_rows_totals_and_the_free_allowance(fake):
    res = client.get("/api/usage?from=2026-12-01&to=2026-12-02", headers=ADMIN)
    assert res.status_code == 200
    body = res.json()
    assert fake.usage.calls == [(dt.date(2026, 12, 1), dt.date(2026, 12, 2), "day")]
    assert body["rows"][0] == {"period": "2026-12-01", "participantMinutes": 120, "moderationMinutes": 30}
    assert body["totals"] == {"participantMinutes": 165, "moderationMinutes": 30}
    assert body["freeTier"]["usedUsd"] == "0.50"
    assert body["freeTier"]["allowanceUsd"] == "100.00"
    assert body["freeTier"]["betaCreditUsd"] == "50.00"
    assert body["freeTier"]["periodEnd"] == "2026-12-20T00:00:00+00:00"


def test_usage_by_month(fake):
    client.get("/api/usage?from=2026-10-01&to=2026-12-31&granularity=month", headers=ADMIN)
    assert fake.usage.calls == [(dt.date(2026, 10, 1), dt.date(2026, 12, 31), "month")]
    assert client.get("/api/usage?granularity=week", headers=ADMIN).status_code == 422


def test_csv(fake):
    res = client.get("/api/usage.csv?from=2026-12-01&to=2026-12-02", headers=ADMIN)
    assert res.headers["content-type"].startswith("text/csv")
    assert 'filename="purpleume-usage-2026-12-01-2026-12-02.csv"' in res.headers["content-disposition"]
    assert res.text == "period,participant_minutes,moderation_minutes\n2026-12-01,120,30\n2026-12-02,45,0\n"


def test_date_range_defaults_to_the_last_30_days():
    assert app.date_range("", "", dt.date(2026, 12, 9)) == (dt.date(2026, 11, 10), dt.date(2026, 12, 9))


@pytest.mark.parametrize(
    "from_, to",
    [("2026-12-10", "2026-12-01"), ("2026-01-01", "2026-12-01"), ("yesterday", "")],
)
def test_date_range_refuses_bad_ranges(from_, to):
    with pytest.raises(HTTPException) as err:
        app.date_range(from_, to, dt.date(2026, 12, 9))
    assert err.value.status_code == 400


def test_bad_ranges_are_refused_before_any_request(fake):
    assert client.get("/api/usage?from=2026-01-01&to=2026-12-01", headers=ADMIN).status_code == 400
    assert fake.usage.calls == []
