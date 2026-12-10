// The connection quality logic, apart from the widgets so it can be tested:
// bars and words for each quality, the latest quality per participant, and
// the watch on your own quality that suggests turning the camera off.
import 'package:flutter/foundation.dart';
import 'package:purpleume/purpleume.dart';

/// Signal bars out of three. `lost` means no media is flowing.
int barsFor(ConnectionQuality q) => switch (q) {
      ConnectionQuality.excellent => 3,
      ConnectionQuality.good => 2,
      ConnectionQuality.poor => 1,
      ConnectionQuality.lost => 0,
    };

bool isWeak(ConnectionQuality q) => q == ConnectionQuality.poor || q == ConnectionQuality.lost;

/// What the bars mean, for a tooltip. Someone else's weak bars say the problem
/// is on their side; your own name the usual causes.
String describe(ConnectionQuality q, {required bool isYou, String who = 'Their'}) => switch (q) {
      ConnectionQuality.excellent || ConnectionQuality.good => isYou ? 'Your connection is fine' : '$who connection is fine',
      ConnectionQuality.poor => isYou
          ? 'Your connection is weak: weak Wi-Fi, a busy upload or a VPN'
          : '$who connection is weak, not yours',
      ConnectionQuality.lost => isYou ? 'No media is getting through from you' : 'No media is getting through from them',
    };

/// The latest quality of each participant by identity, one notifier each, so
/// a quality change repaints that participant's icon only.
class QualityBoard {
  final Map<String, ValueNotifier<ConnectionQuality>> _byIdentity = {};

  /// The notifier for [identity], created on first use with [initial] (the
  /// participant's `connectionQuality`, `good` until the first measurement).
  ValueNotifier<ConnectionQuality> of(String identity, [ConnectionQuality initial = ConnectionQuality.good]) =>
      _byIdentity.putIfAbsent(identity, () => ValueNotifier(initial));

  void set(String identity, ConnectionQuality q) => of(identity, q).value = q;

  /// Keeps the identities still in the room and drops the rest.
  void retain(Iterable<String> identities) {
    final keep = identities.toSet();
    for (final id in _byIdentity.keys.where((id) => !keep.contains(id)).toList()) {
      _byIdentity.remove(id)!.dispose();
    }
  }

  void dispose() {
    for (final n in _byIdentity.values) {
      n.dispose();
    }
    _byIdentity.clear();
  }
}

/// Watches your own quality and says, once per weak spell, when it has been
/// `poor` or `lost` for [after]. Quality events arrive only on a change, so
/// call [check] from a timer as well.
class PoorWatch {
  PoorWatch({this.after = const Duration(seconds: 20)});
  final Duration after;
  DateTime? _since;
  bool _told = false;

  /// Record a new quality. True when the suggestion should show now.
  bool update(ConnectionQuality q, DateTime now) {
    if (!isWeak(q)) {
      _since = null;
      _told = false;
      return false;
    }
    _since ??= now;
    return check(now);
  }

  /// True once, when the weak spell has lasted [after].
  bool check(DateTime now) {
    final since = _since;
    if (since == null || _told || now.difference(since) < after) return false;
    _told = true;
    return true;
  }
}
