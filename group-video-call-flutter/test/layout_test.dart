import 'package:flutter_test/flutter_test.dart';
import 'package:group_video_call/layout.dart';

void main() {
  test('the grid gets wider as people join', () {
    expect([0, 1, 2, 3, 4, 5, 9, 10, 16].map(columnsFor).toList(), [1, 1, 2, 2, 2, 3, 3, 4, 4]);
  });

  test('past nine tiles the grid has pages, and a page past the end moves back', () {
    final people = List.generate(20, (i) => i);
    expect(pageCount(20), 3);
    expect(pageCount(0), 1);
    final last = pageOf(people, 2);
    expect(last.items, [18, 19]);
    expect(last.page, 2);
    final back = pageOf(people.sublist(0, 5), 2);
    expect(back.items, [0, 1, 2, 3, 4]);
    expect(back.page, 0);
    expect(pageOf(<int>[], 0).items, isEmpty);
  });

  test('a tap spotlights a person, a second tap goes back to the grid', () {
    expect(toggleSpotlight(null, 'a'), 'a');
    expect(toggleSpotlight('a', 'b'), 'b');
    expect(toggleSpotlight('a', 'a'), isNull);
  });

  test('the spotlight goes when that person leaves', () {
    expect(spotlightAmong('a', ['a', 'b']), 'a');
    expect(spotlightAmong('a', ['b']), isNull);
    expect(spotlightAmong(null, ['a']), isNull);
  });
}
