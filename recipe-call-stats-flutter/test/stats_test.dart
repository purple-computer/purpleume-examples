import 'dart:convert';

import 'package:call_stats/stats.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:purpleume/purpleume.dart';

RoomStats sample({double? rtt = 80, double? loss = 0, int up = 900000, int down = 1200000, int t = 0}) => RoomStats(
      rttMs: rtt,
      packetLoss: loss,
      bitrateUp: up,
      bitrateDown: down,
      connectionType: ConnectionType.udp,
      timestamp: 1796860000000 + t,
    );

void main() {
  test('formats, with a dash until measured', () {
    expect(formatRtt(null), '-');
    expect(formatRtt(61.4), '61 ms');
    expect(formatLoss(null), '-');
    expect(formatLoss(0.0123), '1.2 %');
    expect(formatKbps(367196), '367 kbit/s');
    expect(formatPath(null), '-');
    expect(formatPath(ConnectionType.relay), 'relay');
  });

  test('red above 300 ms or 3 % loss, never for unmeasured values', () {
    expect(rttHigh(300), isFalse);
    expect(rttHigh(301), isTrue);
    expect(rttHigh(null), isFalse);
    expect(lossHigh(0.03), isFalse);
    expect(lossHigh(0.031), isTrue);
    expect(lossHigh(null), isFalse);
  });

  test('history keeps the last minute and skips unmeasured round trips', () {
    final h = StatsHistory(capacity: 3);
    for (var i = 0; i < 5; i++) {
      h.add(sample(rtt: i == 4 ? null : 10.0 * i, t: i * 2000));
    }
    expect(h.samples.length, 3);
    expect(h.samples.first.timestamp, 1796860000000 + 4000);
    expect(h.rttSeries, [20.0, 30.0]);
    expect(h.latest!.rttMs, isNull);
    h.clear();
    expect(h.latest, isNull);
  });

  test('the report has the node, the quality and every sample, and no names', () {
    final text = diagnosticsReport(
      room: 'stats-demo',
      roomSid: 'rm_1',
      info: const ConnectionInfo(url: 'wss://edge.example', via: ConnectionVia.edge, edgeId: 'e1'),
      quality: ConnectionQuality.good,
      samples: [sample(), sample(rtt: null, t: 2000)],
    );
    final j = jsonDecode(text) as Map<String, dynamic>;
    expect(j['room'], 'stats-demo');
    expect(j['connection']['via'], 'edge');
    expect(j['quality'], 'good');
    expect((j['samples'] as List).length, 2);
    expect(j['samples'][0]['timestamp'], '2026-12-09T23:46:40.000Z');
    expect(j['samples'][1]['rttMs'], isNull);
  });
}
