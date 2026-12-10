import 'package:device_switch/audio_route.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('reads the routes in a fixed order, without duplicates', () {
    final r = AudioRoutes.fromMap({
      'routes': ['speaker', 'bluetooth', 'earpiece', 'speaker'],
      'current': 'bluetooth',
    });
    expect(r.available, [AudioOutput.earpiece, AudioOutput.speaker, AudioOutput.bluetooth]);
    expect(r.current, AudioOutput.bluetooth);
    expect(r.canChoose, isTrue);
  });

  test('unknown names are left out, and the current one is always listed', () {
    final r = AudioRoutes.fromMap({
      'routes': ['hearing_aid'],
      'current': 'wired',
    });
    expect(r.available, [AudioOutput.wired]);
    expect(r.canChoose, isFalse);
  });

  test('anything else gives no routes', () {
    expect(AudioRoutes.fromMap(null).available, isEmpty);
    expect(AudioRoutes.fromMap('speaker').current, isNull);
    expect(AudioRoutes.fromMap({'routes': 'speaker'}).available, isEmpty);
  });
}
