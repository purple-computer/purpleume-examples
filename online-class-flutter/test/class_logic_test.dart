import 'package:flutter_test/flutter_test.dart';
import 'package:online_class/class_logic.dart';

void main() {
  test('a student joins again only when the decision differs from the token', () {
    expect(mustRejoin(connectedCanPublish: false, allowed: false), isFalse);
    expect(mustRejoin(connectedCanPublish: false, allowed: true), isTrue);
    expect(mustRejoin(connectedCanPublish: true, allowed: true), isFalse);
    expect(mustRejoin(connectedCanPublish: true, allowed: false), isTrue);
  });

  test('hands first in the order they went up, then speakers, then by name', () {
    final list = roster(
      {'teacher': 'Teacher', 's-1': 'zoe', 's-2': 'Bo', 's-3': 'Al', 's-4': 'Cy'},
      ['s-4', 's-1'],
      {'s-2'},
    );
    expect(list.map((s) => s.identity), ['s-4', 's-1', 's-2', 's-3']);
    expect(list.first.raised, isTrue);
    expect(list[2].speaking, isTrue);
  });

  test('the teacher is never in the list', () {
    expect(roster({'teacher': 'Teacher'}, const [], const {}), isEmpty);
  });
}
