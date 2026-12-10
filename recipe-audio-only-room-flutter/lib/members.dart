// The member list of the voice room, from the room's participants. Kept apart
// from the widgets so it can be tested without a room.

enum MemberState { speaking, muted, noMicrophone }

class Member {
  const Member({required this.identity, required this.name, required this.state, this.isYou = false});
  final String identity;
  final String name;
  final MemberState state;
  final bool isYou;

  String get label => switch (state) {
        MemberState.speaking => 'Microphone on',
        MemberState.muted => 'Muted',
        MemberState.noMicrophone => 'Listening',
      };
}

/// [micMuted] is `null` when the person has not published a microphone.
MemberState stateOf(bool? micMuted) => switch (micMuted) {
      null => MemberState.noMicrophone,
      true => MemberState.muted,
      false => MemberState.speaking,
    };

/// You first, then everyone else by name.
List<Member> sortMembers(Iterable<Member> members) {
  final list = members.toList()
    ..sort((a, b) {
      if (a.isYou != b.isYou) return a.isYou ? -1 : 1;
      return a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });
  return list;
}

/// The line under the room's name.
String roomLine({required int count, required bool reconnecting}) {
  if (reconnecting) return 'Reconnecting...';
  return count == 1 ? 'Only you so far' : '$count people in the room';
}
