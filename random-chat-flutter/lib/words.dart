// What the app says when the other person leaves, when the call ends, and
// over a video that moderation acts on. Plain functions, so the tests run
// without a room.
import 'package:purpleume/purpleume.dart';

/// The other person left the room. `reason` is the server's
/// `participantLeft.reason`; null when the SDK found them gone itself.
String peerLeftMessage(String? reason) => switch (reason) {
      'kicked' || 'banned' => 'The other person was removed. Looking for someone new...',
      'moderation' => 'The other person was removed by moderation. Looking for someone new...',
      _ => 'The other person left. Looking for someone new...',
    };

/// The room ended for you. `null` when you left it yourself (Next, Stop).
String? endedMessage(DisconnectReason reason, PurpleumeException? error) {
  if (error?.reason == 'spending_limit') return 'This app reached its monthly spending limit. Try again later.';
  return switch (reason) {
    DisconnectReason.clientInitiated => null,
    DisconnectReason.kicked => 'You were removed from the call.',
    DisconnectReason.roomClosed => 'The call ended.',
    _ => 'The call ended: ${reason.value}',
  };
}

/// Words over a video tile, or null when there is nothing to say. The SDK
/// blurs a flagged video or covers it by itself; this only says why.
String? moderationNotice(TrackPublication? pub) {
  if (pub == null) return null;
  return switch (pub.moderation) {
    TrackModerationState.flagged => 'Hidden by moderation',
    TrackModerationState.paused => 'Video is not being checked right now',
    TrackModerationState.unavailable => 'Moderation is unavailable',
    _ => null,
  };
}
