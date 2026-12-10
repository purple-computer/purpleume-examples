// Which screen the phone shows for a call, and what it says when a call
// ends. Plain functions, so the tests run without a room.
import 'dating_api.dart';

enum Screen { matches, incoming, outgoing, inCall }

/// The screen for the latest call. An ended call goes back to the list of
/// matches, with [endedMessage] on top.
Screen screenFor(CallView? call) {
  if (call == null || call.state == 'ended') return Screen.matches;
  if (call.state == 'active') return Screen.inCall;
  return call.incoming ? Screen.incoming : Screen.outgoing;
}

/// Why a call ended, from your side. Null when there is nothing to say (you
/// ended it yourself).
String? endedMessage(CallView call) {
  final name = call.peer.name;
  if (call.endedByMe && call.reason != 'reported') return null;
  return switch (call.reason) {
    'canceled' => call.incoming ? 'Missed call from $name.' : null,
    'declined' => call.incoming ? null : '$name declined the call.',
    'missed' => call.incoming ? 'Missed call from $name.' : '$name did not answer.',
    'hung_up' => '$name hung up.',
    'lost' => 'The call with $name was lost.',
    'reported' => call.endedByMe ? 'You reported $name. They cannot call you again.' : 'The call ended.',
    'moderation' => 'The call ended: moderation flagged a video.',
    _ => 'The call ended.',
  };
}

/// What the server said when a call could not start.
String callError(String serverError, String name) => switch (serverError) {
      'busy' => '$name is in another call, or you are.',
      'blocked' => 'You cannot call $name.',
      _ => serverError,
    };
