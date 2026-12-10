import 'package:flutter_test/flutter_test.dart';
import 'package:grid_layout/layout.dart';
import 'package:purpleume/purpleume.dart';

void main() {
  group('bestGrid', () {
    test('one person fills the width of a wide box', () {
      final f = bestGrid(1, 1600, 900, gap: 0);
      expect(f.columns, 1);
      expect(f.tileWidth, 1600);
    });

    test('a tall phone screen stacks two people', () {
      expect(bestGrid(2, 400, 800).columns, 1);
    });

    test('a wide screen puts two side by side', () {
      expect(bestGrid(2, 1600, 500).columns, 2);
    });

    test('nine on a square box makes three columns', () {
      expect(bestGrid(9, 900, 506).columns, 3);
    });

    test('tiles never overflow the box', () {
      for (var n = 1; n <= 25; n++) {
        final f = bestGrid(n, 390, 700);
        final rows = (n / f.columns).ceil();
        expect(f.columns * f.tileWidth + 4 * (f.columns - 1), lessThanOrEqualTo(390.001));
        expect(rows * f.tileHeight + 4 * (rows - 1), lessThanOrEqualTo(700.001));
      }
    });

    test('an empty or zero-sized box', () {
      expect(bestGrid(0, 100, 100).tileWidth, 0);
      expect(bestGrid(3, 0, 100).tileWidth, 0);
    });
  });

  test('you first, then the order people were first seen, stable when someone leaves', () {
    final o = TileOrder();
    expect(o.order('me', ['bob', 'ada']), ['me', 'bob', 'ada']);
    expect(o.order('me', ['ada', 'cy', 'bob']), ['me', 'bob', 'ada', 'cy']);
    expect(o.order('me', ['cy', 'ada']), ['me', 'ada', 'cy']);
  });

  test('pages', () {
    final tiles = List.generate(20, (i) => i);
    expect(pageCount(20, 9), 3);
    expect(pageCount(0, 9), 1);
    expect(pageOf(tiles, 0, 9), List.generate(9, (i) => i));
    expect(pageOf(tiles, 2, 9), [18, 19]);
    expect(pageOf(tiles, 7, 9), [18, 19]); // clamped
  });

  test('the subscription plan receives exactly the visible cameras', () {
    final plan = subscriptionPlan({'a', 'b', 'c'}, {'b', 'c', 'd'});
    expect(plan.subscribe, {'d'});
    expect(plan.unsubscribe, {'a'});
  });

  test('the layer follows the tile width', () {
    expect(qualityForWidth(180), VideoQuality.low);
    expect(qualityForWidth(300), VideoQuality.medium);
    expect(qualityForWidth(700), VideoQuality.high);
  });

  test('initials', () {
    expect(initials('Ada Lovelace'), 'AL');
    expect(initials('  bob '), 'B');
    expect(initials(''), '?');
    expect(initials('Ana Maria Silva'), 'AM');
  });
}
