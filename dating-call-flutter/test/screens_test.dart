import 'package:dating_call/dating_api.dart';
import 'package:dating_call/screens.dart';
import 'package:flutter_test/flutter_test.dart';

CallView call(String state, {bool incoming = false, String? reason, bool endedByMe = false}) => CallView(
      id: 'call-1',
      state: state,
      reason: reason,
      incoming: incoming,
      peer: const User('sam', 'Sam'),
      endedByMe: endedByMe,
    );

void main() {
  test('the screen follows the call', () {
    expect(screenFor(null), Screen.matches);
    expect(screenFor(call('ringing', incoming: true)), Screen.incoming);
    expect(screenFor(call('ringing')), Screen.outgoing);
    expect(screenFor(call('active')), Screen.inCall);
    expect(screenFor(call('ended', reason: 'hung_up')), Screen.matches);
  });

  test('why a call ended, from each side', () {
    expect(endedMessage(call('ended', reason: 'declined')), 'Sam declined the call.');
    expect(endedMessage(call('ended', reason: 'declined', incoming: true, endedByMe: true)), isNull);
    expect(endedMessage(call('ended', reason: 'missed')), 'Sam did not answer.');
    expect(endedMessage(call('ended', reason: 'missed', incoming: true)), 'Missed call from Sam.');
    expect(endedMessage(call('ended', reason: 'hung_up')), 'Sam hung up.');
    expect(endedMessage(call('ended', reason: 'hung_up', endedByMe: true)), isNull);
    expect(endedMessage(call('ended', reason: 'reported', endedByMe: true)), contains('You reported Sam'));
    expect(endedMessage(call('ended', reason: 'moderation')), contains('moderation'));
  });

  test("the server's refusal in words", () {
    expect(callError('busy', 'Sam'), contains('another call'));
    expect(callError('blocked', 'Sam'), 'You cannot call Sam.');
  });
}
