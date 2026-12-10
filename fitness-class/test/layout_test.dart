import 'package:fitness_class/layout.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:purpleume/purpleume.dart';

void main() {
  test('the instructor goes on the stage, members in the grid with you first', () {
    final layout = arrange(const [
      Person(identity: 'member-b', name: 'bob'),
      Person(identity: 'instructor', name: 'Coach Kim'),
      Person(identity: 'member-a', name: 'Ann'),
      Person(identity: 'member-me', name: 'You', isLocal: true),
    ]);
    expect(layout.stage?.name, 'Coach Kim');
    expect(layout.grid.map((p) => p.identity), ['member-me', 'member-a', 'member-b']);
  });

  test('the instructor sees themselves on the stage', () {
    final layout = arrange(const [
      Person(identity: 'instructor', name: 'You', isLocal: true),
      Person(identity: 'member-a', name: 'Ann'),
    ]);
    expect(layout.stage?.isLocal, isTrue);
    expect(layout.grid.single.name, 'Ann');
  });

  test('before the instructor arrives the stage is empty', () {
    expect(arrange(const [Person(identity: 'member-a', name: 'Ann')]).stage, isNull);
  });

  test('the grid grows by columns', () {
    expect([0, 1, 2, 4, 5, 9, 10, 24].map(gridColumns), [1, 1, 2, 2, 3, 3, 4, 4]);
  });

  test('why the class ended', () {
    expect(leftMessage(DisconnectReason.kicked, null), contains('removed you'));
    expect(leftMessage(DisconnectReason.roomClosed, null), contains('ended the class'));
    expect(
      leftMessage(
        DisconnectReason.unknown,
        const PurpleumeException(PurpleumeErrorCode.forbidden, 'closed', reason: 'spending_limit'),
      ),
      contains('spending limit'),
    );
  });
}
