// What the app reads from the meet-and-greet server, and the countdown.
// Plain Dart, no widgets, so the tests can check it without a device.

/// The server's clock, as seen from this phone. Both apps count down to the
/// end time the server set, so the talent and the fan see the same number
/// even when the phones' clocks differ.
class ServerClock {
  Duration _offset = Duration.zero;

  /// Call with the server's `now` (milliseconds) when an answer arrives.
  void sync(int serverNowMs, {DateTime? localNow}) {
    _offset = Duration(milliseconds: serverNowMs - (localNow ?? DateTime.now()).millisecondsSinceEpoch);
  }

  /// The time left until [endsAtMs] on the server's clock, never negative.
  Duration remaining(int endsAtMs, {DateTime? localNow}) {
    final serverNow = (localNow ?? DateTime.now()).add(_offset).millisecondsSinceEpoch;
    final left = endsAtMs - serverNow;
    return Duration(milliseconds: left < 0 ? 0 : left);
  }
}

/// 1:05 for 65 seconds. Rounds up, so the last second shows 0:01, not 0:00.
String formatCountdown(Duration d) {
  final s = (d.inMilliseconds / 1000).ceil();
  return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
}

/// Where a fan is: the screen to show.
enum FanStage { waiting, called, live, done, missed }

/// The fan's stage from the ticket's status. An unused ticket after joining
/// the queue means the fan was called and did not join in time.
FanStage stageOf(String status) => switch (status) {
      'queued' => FanStage.waiting,
      'called' => FanStage.called,
      'live' => FanStage.live,
      'used' => FanStage.done,
      _ => FanStage.missed,
    };

/// GET /api/turn: the fan's ticket.
class Turn {
  const Turn({required this.status, required this.name, required this.position, required this.turnSeconds, required this.endsAt, required this.now});
  factory Turn.fromJson(Map<String, dynamic> j) => Turn(
        status: j['status'] as String,
        name: j['name'] as String,
        position: j['position'] as int,
        turnSeconds: j['turnSeconds'] as int,
        endsAt: j['endsAt'] as int,
        now: j['now'] as int,
      );
  final String status;
  final String name;
  final int position;
  final int turnSeconds;
  final int endsAt;
  final int now;

  FanStage get stage => stageOf(status);
}

/// A fan as the talent's screen shows them.
class Fan {
  const Fan({required this.id, required this.name, required this.status, required this.endsAt});
  factory Fan.fromJson(Map<String, dynamic> j) =>
      Fan(id: j['id'] as String, name: j['name'] as String, status: j['status'] as String, endsAt: j['endsAt'] as int);
  final String id;
  final String name;
  final String status;
  final int endsAt;

  /// The identity the server puts in this fan's token.
  String get identity => 'fan-$id';
}

/// GET /api/host/state.
class HostState {
  const HostState({required this.current, required this.queued, required this.paused, required this.now});
  factory HostState.fromJson(Map<String, dynamic> j) => HostState(
        current: j['current'] == null ? null : Fan.fromJson(j['current'] as Map<String, dynamic>),
        queued: [for (final f in j['queued'] as List) Fan.fromJson(f as Map<String, dynamic>)],
        paused: j['paused'] as bool,
        now: j['now'] as int,
      );
  final Fan? current;
  final List<Fan> queued;
  final bool paused;
  final int now;
}

class Ticket {
  const Ticket({required this.id, required this.code, required this.status, required this.name, required this.turnSeconds});
  factory Ticket.fromJson(Map<String, dynamic> j) => Ticket(
        id: j['id'] as String,
        code: j['code'] as String,
        status: j['status'] as String,
        name: j['name'] as String,
        turnSeconds: j['turnSeconds'] as int,
      );
  final String id;
  final String code;
  final String status;
  final String name;
  final int turnSeconds;
}
