// What the app says while the SDK reconnects, when it is back, and when the
// call is over, apart from the widgets so it can be tested.
import 'package:purpleume/purpleume.dart';

/// The banner for one reconnect attempt. `Reconnecting` fires once per attempt.
String reconnectingText(int attempt, int delayMs) =>
    'Connection lost. Reconnecting, attempt $attempt (after $delayMs ms)...';

/// The line when the call is back. `resumed`: the same session, nobody saw a
/// thing. Otherwise the SDK joined again as a new session and published your
/// camera and microphone again; the others saw you leave and come back.
String reconnectedText(bool resumed) => resumed
    ? 'Back in the call. The others did not notice.'
    : 'Back in the call as a new session. Your camera and microphone were published again.';

/// The end screen for a room that is over: what to tell the person, and
/// whether a Rejoin button makes sense.
class EndScreen {
  const EndScreen(this.title, this.body, {required this.canRejoin, this.networkTest = false});
  final String title;
  final String body;
  final bool canRejoin;

  /// Offer the network test: the connection itself is the likely cause.
  final bool networkTest;
}

EndScreen endScreenFor(DisconnectReason reason, [PurpleumeException? error]) {
  if (error?.reason == 'spending_limit') {
    return const EndScreen('The call ended', 'The account reached its monthly spending limit.', canRejoin: false);
  }
  return switch (reason) {
    DisconnectReason.clientInitiated => const EndScreen('You left the call', '', canRejoin: true),
    DisconnectReason.reconnectFailed => const EndScreen(
        'Could not get back into the call',
        'The connection did not come back in time. Check the network, then rejoin.',
        canRejoin: true,
        networkTest: true,
      ),
    DisconnectReason.unauthorized =>
      const EndScreen('Your access expired', 'Sign in again to rejoin the call.', canRejoin: false),
    DisconnectReason.kicked => const EndScreen('You were removed from the call', '', canRejoin: false),
    DisconnectReason.roomClosed => const EndScreen('The call was closed', '', canRejoin: false),
    DisconnectReason.replaced =>
      const EndScreen('You joined from another device', 'This device left the call.', canRejoin: false),
    DisconnectReason.regionAtCapacity || DisconnectReason.rateLimited => const EndScreen(
        'The service is busy',
        'Wait a moment, then rejoin.',
        canRejoin: true,
      ),
    _ => EndScreen('The call ended', 'Reason: ${reason.value}.', canRejoin: true),
  };
}
