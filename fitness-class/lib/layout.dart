// Where everyone goes on the class screen: the instructor on the stage, the
// members in a grid under it, you first. Plain data in and out, so the tests
// run without a room.
import 'package:purpleume/purpleume.dart';

/// The instructor's identity, as the server sets it (server/lib/app.ts).
const instructorIdentity = 'instructor';

/// One person in the class, as the layout sees them.
class Person {
  const Person({required this.identity, required this.name, this.isLocal = false});
  final String identity;
  final String name;
  final bool isLocal;
}

class ClassLayout {
  const ClassLayout({required this.stage, required this.grid});

  /// The instructor, or null before they arrive.
  final Person? stage;

  /// The members: you first, then by name.
  final List<Person> grid;
}

ClassLayout arrange(Iterable<Person> people) {
  Person? stage;
  final grid = <Person>[];
  for (final p in people) {
    if (p.identity == instructorIdentity) {
      stage = p;
    } else {
      grid.add(p);
    }
  }
  grid.sort((a, b) {
    if (a.isLocal != b.isLocal) return a.isLocal ? -1 : 1;
    final byName = a.name.toLowerCase().compareTo(b.name.toLowerCase());
    return byName != 0 ? byName : a.identity.compareTo(b.identity);
  });
  return ClassLayout(stage: stage, grid: grid);
}

/// Columns of the member grid: tiles stay big enough to see someone's form.
int gridColumns(int members) {
  if (members <= 1) return 1;
  if (members <= 4) return 2;
  if (members <= 9) return 3;
  return 4;
}

/// Why the class ended for you, in words. `error.reason` is the server's
/// finer reason.
String leftMessage(DisconnectReason reason, PurpleumeException? error) {
  if (error?.reason == 'spending_limit') return 'The class ended: the account reached its monthly spending limit.';
  return switch (reason) {
    DisconnectReason.clientInitiated => 'You left the class.',
    DisconnectReason.kicked => 'The instructor removed you from the class.',
    DisconnectReason.roomClosed => 'The instructor ended the class.',
    DisconnectReason.replaced => 'You joined the class on another device.',
    _ => 'Left the class: ${reason.value}',
  };
}
