// The participant list as plain data, apart from the widgets so it can be
// tested: one row per participant, you first and everyone else in the order
// they came, and a line for each person who leaves.
import 'package:flutter/foundation.dart';
import 'package:purpleume/purpleume.dart';

/// A microphone or camera: not published, published but muted, or on.
enum DeviceState { off, muted, on }

/// One row of the list. Value equality, so an unchanged row notifies nobody.
@immutable
class Member {
  const Member({
    required this.identity,
    required this.name,
    this.isYou = false,
    this.mic = DeviceState.off,
    this.camera = DeviceState.off,
    this.quality = ConnectionQuality.good,
  });

  final String identity;
  final String name;
  final bool isYou;
  final DeviceState mic;
  final DeviceState camera;
  final ConnectionQuality quality;

  @override
  bool operator ==(Object other) =>
      other is Member &&
      other.identity == identity &&
      other.name == name &&
      other.isYou == isYou &&
      other.mic == mic &&
      other.camera == camera &&
      other.quality == quality;

  @override
  int get hashCode => Object.hash(identity, name, isYou, mic, camera, quality);
}

/// The list. It notifies its own listeners only when someone joins or leaves
/// (the rows to show change); each row has a notifier that fires only when
/// that row changes, so the ListView rebuilds the rows that changed.
class Roster extends ChangeNotifier {
  final Map<String, ValueNotifier<Member>> _rows = {};
  final Map<String, int> _seq = {};
  int _next = 0;

  /// Identities in display order: you first, then by arrival.
  List<String> get identities {
    final ids = _rows.keys.toList();
    ids.sort((a, b) {
      final youA = _rows[a]!.value.isYou, youB = _rows[b]!.value.isYou;
      if (youA != youB) return youA ? -1 : 1;
      return _seq[a]!.compareTo(_seq[b]!);
    });
    return ids;
  }

  int get length => _rows.length;

  ValueListenable<Member> row(String identity) => _rows[identity]!;

  /// Bring the list in line with the room: add newcomers at the end, update
  /// changed rows in place, drop who is gone. Returns the members dropped.
  List<Member> sync(Iterable<Member> members) {
    var changed = false;
    final seen = <String>{};
    for (final m in members) {
      seen.add(m.identity);
      final row = _rows[m.identity];
      if (row == null) {
        _rows[m.identity] = ValueNotifier(m);
        _seq[m.identity] = _next++;
        changed = true;
      } else {
        row.value = m; // ValueNotifier fires only when the Member differs
      }
    }
    final gone = <Member>[];
    for (final id in _rows.keys.where((id) => !seen.contains(id)).toList()) {
      final row = _rows.remove(id)!;
      _seq.remove(id);
      gone.add(row.value);
      row.dispose();
      changed = true;
    }
    if (changed) notifyListeners();
    return gone;
  }

  @override
  void dispose() {
    for (final r in _rows.values) {
      r.dispose();
    }
    super.dispose();
  }
}

/// The line for someone who left, from `ParticipantLeft.reason`. `null` means
/// the SDK found them gone itself, after a reconnect. Reasons a newer server
/// adds read like `left`.
String leftLine(String name, String? reason) => switch (reason) {
      'kicked' => '$name was removed from the call',
      'banned' => '$name was removed and banned',
      'moderation' => '$name was removed by moderation',
      'timeout' => '$name lost their connection',
      'replaced' => '$name joined again from another device',
      'room_closed' => 'The call was closed',
      null => '$name left while you were reconnecting',
      _ => '$name left',
    };
