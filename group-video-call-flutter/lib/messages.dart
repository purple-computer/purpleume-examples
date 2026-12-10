import 'package:purpleume/purpleume.dart';

/// An error of the SDK or the meeting server, in a sentence.
String describeError(Object e) {
  if (e is PurpleumeException) {
    return switch (e.code) {
      PurpleumeErrorCode.limitExceeded => 'This meeting is full for the plan of the account.',
      PurpleumeErrorCode.devicePermissionDenied => 'Allow the camera and the microphone for this app in the system settings.',
      PurpleumeErrorCode.deviceNotFound => 'No camera on this device. You can still see and hear the others.',
      _ => '${e.code.value}: ${e.message}',
    };
  }
  return '$e';
}

/// Why the meeting ended for you, in a sentence.
String describeLeft(DisconnectReason reason, PurpleumeException? error) {
  if (error?.reason == 'spending_limit') return 'The meeting ended: the account reached its monthly spending limit.';
  return switch (reason) {
    DisconnectReason.clientInitiated => 'You left the meeting.',
    DisconnectReason.kicked => 'You were removed from the meeting.',
    DisconnectReason.roomClosed => 'The meeting was closed.',
    DisconnectReason.replaced => 'You joined this meeting from another device.',
    DisconnectReason.reconnectFailed => 'The connection was lost.',
    _ => 'Left the meeting: ${reason.value}',
  };
}
