import 'package:flutter_test/flutter_test.dart';
import 'package:purpleume/purpleume.dart';
import 'package:random_chat/words.dart';

void main() {
  test('why the other person left', () {
    expect(peerLeftMessage('left'), startsWith('The other person left'));
    expect(peerLeftMessage(null), startsWith('The other person left'));
    expect(peerLeftMessage('banned'), contains('removed'));
    expect(peerLeftMessage('moderation'), contains('moderation'));
  });

  test('leaving yourself says nothing; being removed or the spending limit does', () {
    expect(endedMessage(DisconnectReason.clientInitiated, null), isNull);
    expect(endedMessage(DisconnectReason.kicked, null), contains('removed'));
    expect(
      endedMessage(DisconnectReason.unknown, const PurpleumeException(PurpleumeErrorCode.forbidden, 'x', reason: 'spending_limit')),
      contains('spending limit'),
    );
  });

  test('what moderation is doing to a video', () {
    expect(moderationNotice(null), isNull);
  });
}
