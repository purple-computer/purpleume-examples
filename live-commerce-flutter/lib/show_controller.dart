// The show's state that is not audio or video: the card on screen, the pin,
// the comments and the end of the show. The Flutter SDK carries audio and
// video only, so the app asks the server for the rest every two seconds.
import 'dart:async';
import 'dart:math';

import 'package:material_ui/material_ui.dart' show ChangeNotifier;

import 'api.dart';
import 'models.dart';

class ShowController extends ChangeNotifier {
  ShowController(this.api, {this.interval = const Duration(seconds: 2)});

  final ShowApi api;
  final Duration interval;

  ProductCard? card;
  Comment? pinned;
  List<Comment> comments = const [];
  List<ProductCard> shown = const [];
  bool ended = false;

  /// The last error of the feed, shown under the video until the next answer.
  String? error;

  int _after = 0;
  Timer? _timer;
  bool _busy = false;

  void start() {
    poll();
    _timer ??= Timer.periodic(interval, (_) => poll());
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
  }

  Future<void> poll() async {
    if (_busy) return;
    _busy = true;
    try {
      apply(await api.feed(after: _after));
      error = null;
    } on ApiException catch (e) {
      error = e.message;
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Takes one answer of the feed. Comments are asked for from the last one
  /// the feed returned, so a comment of your own (added at once) never makes
  /// the app skip one that someone else wrote just before it.
  void apply(Feed f) {
    card = f.card;
    pinned = f.pinned;
    shown = f.shown;
    ended = f.ended;
    if (f.comments.isNotEmpty) {
      _after = max(_after, f.comments.map((c) => c.id).reduce(max));
      _add(f.comments);
    }
  }

  void _add(List<Comment> more) {
    final byId = {for (final c in comments) c.id: c, for (final c in more) c.id: c};
    final list = byId.values.toList()..sort((a, b) => a.id.compareTo(b.id));
    comments = list.length > 50 ? list.sublist(list.length - 50) : list;
  }

  Future<void> comment(String text) async {
    _add([await api.comment(text)]);
    notifyListeners();
  }

  Future<void> show(String productId) async {
    card = await api.show(productId);
    notifyListeners();
  }

  Future<void> pin(Comment c) async {
    await api.pin(c.id);
    pinned = c;
    notifyListeners();
  }

  @override
  void dispose() {
    stop();
    super.dispose();
  }
}
