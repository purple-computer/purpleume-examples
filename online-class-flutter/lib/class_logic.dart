// Decisions of the class screens that do not need a room: when a student
// joins again, and the order of the teacher's list. The tests run them as
// they are.

/// The teacher's identity, as the server sets it (server/lib/store.ts).
const teacherIdentity = 'teacher';

/// True when the student must leave and join again with a new token: the
/// teacher allowed or stopped them, and a token's grants are fixed for the
/// connection it opens.
bool mustRejoin({required bool connectedCanPublish, required bool allowed}) => connectedCanPublish != allowed;

/// A student in the teacher's list.
class Student {
  const Student({required this.identity, required this.name, required this.raised, required this.speaking});
  final String identity;
  final String name;
  final bool raised;
  final bool speaking;
}

/// Hands up first, in the order they went up; then those speaking; then the
/// rest by name.
List<Student> roster(Map<String, String> namesByIdentity, List<String> hands, Set<String> speaking) {
  int rank(Student s) => s.raised ? 0 : (s.speaking ? 1 : 2);
  final students = [
    for (final e in namesByIdentity.entries)
      if (e.key != teacherIdentity)
        Student(identity: e.key, name: e.value, raised: hands.contains(e.key), speaking: speaking.contains(e.key)),
  ];
  students.sort((a, b) {
    final r = rank(a).compareTo(rank(b));
    if (r != 0) return r;
    if (a.raised) return hands.indexOf(a.identity).compareTo(hands.indexOf(b.identity));
    return a.name.toLowerCase().compareTo(b.name.toLowerCase());
  });
  return students;
}
