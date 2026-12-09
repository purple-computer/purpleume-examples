import asyncio
import base64
import json

import pytest
from purpleume import rtc

import probe

# A made-up secret in the right format: these tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"


def cfg(**kw):
    return probe.Config(api_secret=SECRET, room="stage", **kw)


def stats(rtt, sent, received, relayed=False):
    return rtc.ConnectionStats(relayed=relayed, round_trip_time=rtt, bytes_sent=sent, bytes_received=received)


def test_config_from_env():
    c = probe.Config.from_env({"PURPLEUME_API_SECRET": SECRET, "ROOM": "stage", "STATS_EVERY": "2", "PORT": "4100"})
    assert (c.room, c.every, c.port, c.max_resolution) == ("stage", 2.0, 4100, "720p")
    for env, words in [
        ({}, "PURPLEUME_API_SECRET"),
        ({"PURPLEUME_API_SECRET": "pum_sk_short", "ROOM": "x"}, "complete"),
        ({"PURPLEUME_API_SECRET": SECRET}, "ROOM"),
        ({"PURPLEUME_API_SECRET": SECRET, "ROOM": "x", "STATS_EVERY": "0.1"}, "1 second"),
        ({"PURPLEUME_API_SECRET": SECRET, "ROOM": "x", "STATS_EVERY": "soon"}, "numbers"),
    ]:
        with pytest.raises(ValueError, match=words):
            probe.Config.from_env(env)


def test_token_only_receives():
    token = probe.mint_token(cfg())
    payload = token.split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    assert claims["room"] == "stage" and claims["sub"] == "stats-probe"
    assert claims["maxResolution"] == "720p"
    assert claims["grants"] == {"publish": False, "subscribe": True, "sources": [], "message": False}


def test_interval_bitrates():
    first = stats(0.02, 1000, 10_000)
    assert probe.interval(None, first, 100.0, 1.0) is None  # nothing to compare with yet
    # 625,000 bytes received and 25,000 sent in 5 s: 1,000 and 40 kbit/s.
    iv = probe.interval((first, 100.0), stats(0.045, 26_000, 635_000, relayed=True), 105.0, 2.0)
    assert iv.recv_kbps == pytest.approx(1000)
    assert iv.send_kbps == pytest.approx(40)
    assert iv.rtt_ms == pytest.approx(45)
    assert iv.relayed and iv.seconds == 5
    assert iv.as_json("stage")["rttMs"] == 45.0


def test_interval_after_reconnect_and_without_rtt():
    before = stats(0.02, 50_000, 900_000)
    # The counters start again on a new connection: no interval across it.
    assert probe.interval((before, 100.0), stats(0.02, 10, 1_000), 105.0, 0) is None
    iv = probe.interval((before, 100.0), stats(None, 50_000, 950_000), 105.0, 0)
    assert iv.rtt_ms is None and iv.as_json("stage")["rttMs"] is None


class FakeRoom:
    """Answers stats() from a list, then None (no connection)."""

    def __init__(self, readings):
        self.readings = list(readings)

    async def stats(self):
        return self.readings.pop(0) if self.readings else None


def test_watch_logs_one_line_per_interval(caplog):
    p = probe.Probe(cfg(every=0.01, rtt_warn_ms=100))
    room = FakeRoom([stats(0.02, 0, 0), None, stats(0.25, 0, 50_000)])

    async def run():
        task = asyncio.create_task(p.watch(room))
        await asyncio.sleep(0.2)
        task.cancel()

    asyncio.run(run())
    assert len(p.lines) == 1  # the first reading only starts, the None is skipped
    line = json.loads(p.lines[0])
    assert line["room"] == "stage" and line["rttMs"] == 250.0 and line["recvKbps"] > 0
    assert p.last.rtt_ms == pytest.approx(250)
    assert "round-trip time 250 ms" in caplog.text


def test_reconnected_resets_the_previous_reading():
    p = probe.Probe(cfg())
    p.prev = (stats(0.02, 1, 1), 1.0)
    asyncio.run(p.on_event(None, rtc.Reconnected(resumed=False)))
    assert p.prev is None


def test_routes():
    p = probe.Probe(cfg())
    assert probe.respond("/healthz", None, "stage")[0] == 200
    status, body, _ = probe.respond("/stats", p, "stage")
    assert status == 200 and json.loads(body) == {"room": "stage", "last": None}
    p.last = probe.Interval(at=1.0, rtt_ms=12.0, recv_kbps=500, send_kbps=0, relayed=False, seconds=5)
    assert json.loads(probe.respond("/stats", p, "stage")[1])["last"]["recvKbps"] == 500
    assert probe.respond("/nope", p, "stage")[0] == 404


def test_http_server_answers_healthz():
    async def run():
        server = await probe.serve(0, None, "stage")
        port = server.sockets[0].getsockname()[1]
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(b"GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n")
        data = await reader.read()
        writer.close()
        server.close()
        return data

    data = asyncio.run(run())
    assert data.startswith(b"HTTP/1.1 200 OK") and data.endswith(b"ok\n")
