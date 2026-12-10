// What a tile shows about one person's tracks, from their publications. Kept
// apart from the widgets so it can be tested without a room.

/// One participant's tile: a microphone badge, and initials instead of the
/// video while the camera is off.
class TileState {
  const TileState({required this.micOff, required this.cameraOff, required this.initials});

  /// The microphone is muted, or not published at all.
  final bool micOff;

  /// The camera is muted, not published, or not received yet.
  final bool cameraOff;
  final String initials;

  /// [micMuted] and [cameraMuted] are `null` when that source is not
  /// published. [hasVideo] is false until the camera track is received.
  factory TileState.of({required String name, bool? micMuted, bool? cameraMuted, bool hasVideo = true}) => TileState(
        micOff: micMuted ?? true,
        cameraOff: (cameraMuted ?? true) || !hasVideo,
        initials: initialsOf(name),
      );

  /// What a screen reader says for the tile.
  String describe(String name) =>
      '$name, microphone ${micOff ? 'off' : 'on'}, camera ${cameraOff ? 'off' : 'on'}';
}

/// Up to two letters: "Ada Lovelace" -> "AL", "ada" -> "A".
String initialsOf(String name) {
  final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).take(2);
  final letters = words.map((w) => String.fromCharCode(w.runes.first).toUpperCase()).join();
  return letters.isEmpty ? '?' : letters;
}

/// The label of your own button for one source, and what tapping it does.
/// [byServer]: a host muted it through the server; only the server can lift
/// that, so the button explains instead of trying.
({String label, bool canToggle}) ownButton({required String source, required bool muted, required bool byServer}) {
  if (byServer) return (label: 'Host muted your $source', canToggle: false);
  return (label: muted ? 'Turn $source on' : 'Turn $source off', canToggle: true);
}
