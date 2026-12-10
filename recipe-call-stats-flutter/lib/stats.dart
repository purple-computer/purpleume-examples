// The stats logic, apart from the widgets so it can be tested: formatting,
// the thresholds that turn a number red, the last minute of samples, and the
// report the Copy diagnostics button writes.
import 'dart:convert';

import 'package:purpleume/purpleume.dart';

/// Round trip above this is shown in red.
const rttLimitMs = 300.0;

/// Packet loss above this fraction (3 %) is shown in red.
const lossLimit = 0.03;

/// `null` means not measured yet: the first values come a second or two after
/// joining.
String formatRtt(double? ms) => ms == null ? '-' : '${ms.round()} ms';
String formatLoss(double? fraction) => fraction == null ? '-' : '${(fraction * 100).toStringAsFixed(1)} %';
String formatKbps(int bitsPerSecond) => '${(bitsPerSecond / 1000).round()} kbit/s';
String formatPath(ConnectionType? type) => type?.value ?? '-';

bool rttHigh(double? ms) => ms != null && ms > rttLimitMs;
bool lossHigh(double? fraction) => fraction != null && fraction > lossLimit;

/// The last [capacity] samples, oldest first. At one sample every two
/// seconds, 30 samples are the last minute.
class StatsHistory {
  StatsHistory({this.capacity = 30});
  final int capacity;
  final List<RoomStats> _samples = [];

  List<RoomStats> get samples => List.unmodifiable(_samples);
  RoomStats? get latest => _samples.isEmpty ? null : _samples.last;

  void add(RoomStats s) {
    _samples.add(s);
    if (_samples.length > capacity) _samples.removeRange(0, _samples.length - capacity);
  }

  /// After a reconnect: rates from before it would mislead.
  void clear() => _samples.clear();

  /// The round trips for the sparkline, skipping samples not measured yet.
  List<double> get rttSeries => [
        for (final s in _samples)
          if (s.rttMs != null) s.rttMs!,
      ];
}

/// The JSON for a support ticket: room, node, your quality and the samples.
/// No media and no participant names.
String diagnosticsReport({
  required String room,
  required String roomSid,
  required ConnectionInfo info,
  required ConnectionQuality quality,
  required List<RoomStats> samples,
}) =>
    const JsonEncoder.withIndent('  ').convert({
      'room': room,
      'roomSid': roomSid,
      'connection': {'via': info.via.value, 'url': info.url, 'edgeId': info.edgeId, 'coreId': info.coreId},
      'quality': quality.value,
      'samples': [
        for (final s in samples)
          {
            'timestamp': DateTime.fromMillisecondsSinceEpoch(s.timestamp, isUtc: true).toIso8601String(),
            'rttMs': s.rttMs,
            'packetLoss': s.packetLoss,
            'bitrateUp': s.bitrateUp,
            'bitrateDown': s.bitrateDown,
            'connectionType': s.connectionType?.value,
          },
      ],
    });
