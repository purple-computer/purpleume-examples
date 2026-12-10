import 'package:audio_only_room/members.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the microphone state of a member', () {
    expect(stateOf(null), MemberState.noMicrophone);
    expect(stateOf(true), MemberState.muted);
    expect(stateOf(false), MemberState.speaking);
  });

  test('you first, then by name, ignoring case', () {
    final sorted = sortMembers([
      const Member(identity: 'b', name: 'bob', state: MemberState.muted),
      const Member(identity: 'y', name: 'Zoe', state: MemberState.speaking, isYou: true),
      const Member(identity: 'a', name: 'Ana', state: MemberState.speaking),
    ]);
    expect(sorted.map((m) => m.identity), ['y', 'a', 'b']);
  });

  test('the line under the title', () {
    expect(roomLine(count: 1, reconnecting: false), 'Only you so far');
    expect(roomLine(count: 3, reconnecting: false), '3 people in the room');
    expect(roomLine(count: 3, reconnecting: true), 'Reconnecting...');
  });
}
