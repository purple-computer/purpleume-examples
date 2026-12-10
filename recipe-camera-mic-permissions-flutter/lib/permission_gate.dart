// The camera and microphone permissions, turned into one state for the
// screen. iOS and Android differ underneath: Android asks twice and then
// answers permanentlyDenied ("Don't allow" twice, or "Don't ask again");
// iOS asks once, and any refusal is permanentlyDenied. Either way only the
// system settings can change the answer then.
import 'package:permission_handler/permission_handler.dart';

enum Gate {
  /// Not asked yet in this run of the app: explain, then ask.
  ask,

  /// Both allowed: join with the camera and the microphone.
  ready,

  /// The microphone is allowed and the camera is not: join with the
  /// microphone only, or ask for the camera again.
  microphoneOnly,

  /// The microphone was refused but the system will ask again.
  askAgain,

  /// The microphone was refused for good: only the system settings help.
  openSettings,
}

class GateState {
  const GateState(this.gate, {this.cameraBlocked = false});
  final Gate gate;

  /// The camera was refused for good: the settings are the way to turn it on.
  final bool cameraBlocked;

  /// What the token may allow for this state.
  List<String> get sources => switch (gate) {
        Gate.ready => const ['camera', 'microphone'],
        Gate.microphoneOnly => const ['microphone'],
        _ => const [],
      };

  @override
  bool operator ==(Object other) => other is GateState && other.gate == gate && other.cameraBlocked == cameraBlocked;

  @override
  int get hashCode => Object.hash(gate, cameraBlocked);

  @override
  String toString() => 'GateState($gate, cameraBlocked: $cameraBlocked)';
}

bool _allowed(PermissionStatus s) => s.isGranted || s.isLimited;
bool _blocked(PermissionStatus s) => s.isPermanentlyDenied || s.isRestricted;

// purpleume:excerpt start
/// One state for the screen from the two statuses. [asked]: the app has
/// asked in this run; before that both read `denied` on both systems.
GateState decide(PermissionStatus camera, PermissionStatus microphone, {required bool asked}) {
  if (_allowed(camera) && _allowed(microphone)) return const GateState(Gate.ready);
  // The call needs the microphone.
  if (_blocked(microphone)) return GateState(Gate.openSettings, cameraBlocked: _blocked(camera));
  if (_allowed(microphone)) return GateState(Gate.microphoneOnly, cameraBlocked: _blocked(camera));
  return GateState(asked ? Gate.askAgain : Gate.ask, cameraBlocked: _blocked(camera));
}

/// Asks and checks through permission_handler. The purpleUMe SDK never asks
/// by itself: publishing without the permission fails with
/// `devicePermissionDenied`.
class PermissionService {
  bool _asked = false;

  /// The state now, without a dialog. Call it again when the app comes back
  /// from the settings.
  Future<GateState> check() async =>
      decide(await Permission.camera.status, await Permission.microphone.status, asked: _asked);

  /// Shows the system dialogs (only for permissions the system still asks).
  Future<GateState> request() async {
    _asked = true;
    final r = await [Permission.camera, Permission.microphone].request();
    return decide(r[Permission.camera]!, r[Permission.microphone]!, asked: true);
  }

  Future<bool> openSettings() => openAppSettings();
}
// purpleume:excerpt end
