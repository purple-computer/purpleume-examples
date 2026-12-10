import 'package:camera_mic_permissions/permission_gate.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:permission_handler/permission_handler.dart';

const granted = PermissionStatus.granted;
const denied = PermissionStatus.denied;
const forever = PermissionStatus.permanentlyDenied;
const restricted = PermissionStatus.restricted;

void main() {
  test('both allowed: ready, with both sources', () {
    final s = decide(granted, granted, asked: true);
    expect(s, const GateState(Gate.ready));
    expect(s.sources, ['camera', 'microphone']);
    expect(decide(PermissionStatus.limited, granted, asked: false).gate, Gate.ready);
  });

  test('before the first question both read denied: ask', () {
    expect(decide(denied, denied, asked: false), const GateState(Gate.ask));
  });

  test('refused once on Android: ask again', () {
    expect(decide(denied, denied, asked: true), const GateState(Gate.askAgain));
  });

  test('the microphone refused for good (any refusal on iOS): open the settings', () {
    expect(decide(forever, forever, asked: true), const GateState(Gate.openSettings, cameraBlocked: true));
    expect(decide(granted, forever, asked: true).gate, Gate.openSettings);
    expect(decide(granted, restricted, asked: true).gate, Gate.openSettings);
  });

  test('the microphone only: join without the camera', () {
    final s = decide(denied, granted, asked: true);
    expect(s, const GateState(Gate.microphoneOnly));
    expect(s.sources, ['microphone']);
    expect(decide(forever, granted, asked: true), const GateState(Gate.microphoneOnly, cameraBlocked: true));
  });

  test('no sources until the microphone is allowed', () {
    expect(decide(granted, denied, asked: true).sources, isEmpty);
  });
}
