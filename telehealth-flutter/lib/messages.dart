import 'package:purpleume/purpleume.dart';

/// An error of the SDK or the clinic server, in a sentence.
String describeError(Object e) {
  if (e is PurpleumeException) {
    return switch (e.code) {
      PurpleumeErrorCode.devicePermissionDenied => 'Allow the camera and the microphone for this app in the system settings.',
      PurpleumeErrorCode.deviceNotFound => 'No camera on this device. The clinician can still hear you.',
      PurpleumeErrorCode.limitExceeded => 'A limit of the plan stopped this.',
      _ => '${e.code.value}: ${e.message}',
    };
  }
  return '$e';
}

/// Why the visit ended for you, in a sentence.
String describeLeft(DisconnectReason reason, PurpleumeException? error) {
  if (error?.reason == 'spending_limit') return 'The visit ended: the account reached its monthly spending limit.';
  return switch (reason) {
    DisconnectReason.roomClosed => 'The visit has ended.',
    DisconnectReason.clientInitiated => 'You left the visit.',
    DisconnectReason.reconnectFailed => 'The connection was lost.',
    DisconnectReason.replaced => 'You joined this visit from another device.',
    _ => 'Left the visit: ${reason.value}',
  };
}
