import 'package:flutter_test/flutter_test.dart';
import 'package:purpleume/purpleume.dart';
import 'package:reconnection/connection.dart';

void main() {
  test('the banner names the attempt and the delay', () {
    expect(reconnectingText(2, 480), 'Connection lost. Reconnecting, attempt 2 (after 480 ms)...');
  });

  test('a resumed session and a new one read differently', () {
    expect(reconnectedText(true), contains('did not notice'));
    expect(reconnectedText(false), contains('new session'));
  });

  test('reconnect_failed offers Rejoin and the network test', () {
    final s = endScreenFor(DisconnectReason.reconnectFailed);
    expect(s.canRejoin, isTrue);
    expect(s.networkTest, isTrue);
  });

  test('kicked, room_closed, replaced and unauthorized offer no Rejoin', () {
    for (final r in [
      DisconnectReason.kicked,
      DisconnectReason.roomClosed,
      DisconnectReason.replaced,
      DisconnectReason.unauthorized,
    ]) {
      expect(endScreenFor(r).canRejoin, isFalse, reason: r.value);
    }
  });

  test('leaving yourself and a busy service can rejoin', () {
    expect(endScreenFor(DisconnectReason.clientInitiated).canRejoin, isTrue);
    expect(endScreenFor(DisconnectReason.regionAtCapacity).canRejoin, isTrue);
  });

  test('the spending limit wins over the reason', () {
    const error = PurpleumeException(PurpleumeErrorCode.forbidden, 'closed', reason: 'spending_limit');
    final s = endScreenFor(DisconnectReason.roomClosed, error);
    expect(s.body, contains('spending limit'));
    expect(s.canRejoin, isFalse);
  });

  test('an unknown reason says which', () {
    expect(endScreenFor(DisconnectReason.unknown).body, 'Reason: unknown.');
  });
}
