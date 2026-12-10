// The grid's arithmetic and the spotlight, kept apart from the widgets so
// that they can be tested.
import 'dart:math';

/// Tiles on one page of the grid. Past this, the grid has pages.
const pageSize = 9;

/// Columns for `n` tiles: 1, 1, 2, 2, 2, 3, 3, 3, 3, 3 ...
int columnsFor(int n) => max(1, sqrt(n).ceil());

/// How many pages `n` tiles fill.
int pageCount(int n, {int size = pageSize}) => max(1, (n / size).ceil());

/// The tiles of `page` (from 0), moved back to the last page when people left.
({List<T> items, int page}) pageOf<T>(List<T> items, int page, {int size = pageSize}) {
  final last = pageCount(items.length, size: size) - 1;
  final p = page.clamp(0, last);
  final end = min(items.length, (p + 1) * size);
  return (items: items.sublist(min(items.length, p * size), end), page: p);
}

/// The spotlight after someone tapped `tapped`: tapping the spotlighted tile
/// again goes back to the grid.
String? toggleSpotlight(String? current, String tapped) => current == tapped ? null : tapped;

/// The spotlight, or none when that person has left the meeting.
String? spotlightAmong(String? spotlight, Iterable<String> present) =>
    spotlight != null && present.contains(spotlight) ? spotlight : null;
