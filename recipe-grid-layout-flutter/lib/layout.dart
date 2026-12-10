// The grid logic, apart from the widgets so it can be tested: the column
// count that makes tiles largest, a stable order, pages, which cameras to
// receive, the simulcast layer for a tile's width, and initials.
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:purpleume/purpleume.dart';

/// Columns and tile size for [count] tiles in a [width] x [height] box.
@immutable
class GridFit {
  const GridFit(this.columns, this.tileWidth, this.tileHeight);
  final int columns;
  final double tileWidth;
  final double tileHeight;

  @override
  String toString() => 'GridFit($columns, ${tileWidth.toStringAsFixed(1)} x ${tileHeight.toStringAsFixed(1)})';
}

/// Tries every column count and keeps the one with the largest tile of the
/// given aspect ratio that fits the box.
GridFit bestGrid(int count, double width, double height, {double aspect = 16 / 9, double gap = 4}) {
  if (count <= 0 || width <= 0 || height <= 0) return const GridFit(1, 0, 0);
  var chosen = const GridFit(1, 0, 0);
  for (var cols = 1; cols <= count; cols++) {
    final rows = (count / cols).ceil();
    var w = (width - gap * (cols - 1)) / cols;
    var h = w / aspect;
    final maxH = (height - gap * (rows - 1)) / rows;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    if (w > chosen.tileWidth) chosen = GridFit(cols, w, h);
  }
  return chosen;
}

/// The order of the tiles: you first, everyone else in the order they were
/// first seen. The number never changes, so tiles do not jump when somebody
/// leaves.
class TileOrder {
  final Map<String, int> _seq = {};
  int _next = 0;

  List<String> order(String you, Iterable<String> others) {
    final ids = others.toList();
    for (final id in ids) {
      _seq.putIfAbsent(id, () => _next++);
    }
    ids.sort((a, b) => _seq[a]!.compareTo(_seq[b]!));
    return [you, ...ids];
  }
}

int pageCount(int tiles, int perPage) => max(1, (tiles / perPage).ceil());

/// The tiles of one page; [page] is clamped to the pages there are.
List<T> pageOf<T>(List<T> tiles, int page, int perPage) {
  final p = page.clamp(0, pageCount(tiles.length, perPage) - 1);
  return tiles.skip(p * perPage).take(perPage).toList();
}

/// What to change so that exactly the [visible] cameras are received.
({Set<String> subscribe, Set<String> unsubscribe}) subscriptionPlan(Set<String> subscribed, Set<String> visible) =>
    (subscribe: visible.difference(subscribed), unsubscribe: subscribed.difference(visible));

/// The highest simulcast layer worth receiving for a tile this wide (logical
/// pixels): small tiles take the low layer, a large one the full picture.
VideoQuality qualityForWidth(double width) => width < 240
    ? VideoQuality.low
    : width < 480
        ? VideoQuality.medium
        : VideoQuality.high;

/// Up to two initials for a tile without video.
String initials(String name) {
  final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
  if (words.isEmpty) return '?';
  return words.take(2).map((w) => String.fromCharCode(w.runes.first).toUpperCase()).join();
}
