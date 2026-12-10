// Where call audio plays: earpiece, speaker, wired headset or Bluetooth.
// The purpleUMe SDK picks a route by itself; this small platform channel
// (MainActivity.kt, AudioRoutePlugin.swift) lets the person choose another.
import 'package:flutter/services.dart';

enum AudioOutput {
  earpiece('Earpiece'),
  speaker('Speaker'),
  wired('Headset'),
  bluetooth('Bluetooth');

  const AudioOutput(this.label);
  final String label;

  static AudioOutput? fromName(Object? name) {
    for (final o in values) {
      if (o.name == name) return o;
    }
    return null;
  }
}

/// The outputs that can be chosen now, and the one in use.
class AudioRoutes {
  const AudioRoutes(this.available, this.current);

  /// In the order of [AudioOutput], without duplicates.
  final List<AudioOutput> available;
  final AudioOutput? current;

  static const none = AudioRoutes([], null);

  /// From the channel's map: `{"routes": ["speaker", ...], "current": "speaker"}`.
  /// Names this app does not know are left out.
  factory AudioRoutes.fromMap(Object? data) {
    if (data is! Map) return none;
    final names = data['routes'] is List ? data['routes'] as List : const [];
    final found = names.map(AudioOutput.fromName).whereType<AudioOutput>().toSet();
    final current = AudioOutput.fromName(data['current']);
    if (current != null) found.add(current);
    return AudioRoutes(AudioOutput.values.where(found.contains).toList(), current);
  }

  /// A list only when two or more outputs are connected.
  bool get canChoose => available.length > 1;
}

/// The platform channel. Widgets read [routes]; only the call screen calls
/// [choose].
class AudioRouteChannel {
  static const _methods = MethodChannel('example.purpleume/audio_route');
  static const _changes = EventChannel('example.purpleume/audio_route/changes');

  Future<AudioRoutes> current() async => AudioRoutes.fromMap(await _methods.invokeMethod('get'));

  Future<AudioRoutes> choose(AudioOutput output) async =>
      AudioRoutes.fromMap(await _methods.invokeMethod('set', output.name));

  /// A new value whenever a headset connects or disconnects, or the route
  /// changes for another reason.
  Stream<AudioRoutes> changes() => _changes.receiveBroadcastStream().map(AudioRoutes.fromMap);
}
