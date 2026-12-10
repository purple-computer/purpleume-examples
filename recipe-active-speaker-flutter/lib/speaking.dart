// Who is speaking, from the Go service in server/. The Flutter SDK gives the
// app no audio levels, so the service listens in the room and sends
// {"speaking": ["user-...", ...]} over a WebSocket whenever that changes.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';

/// The identity of the service's own participant. The grid leaves it out.
const meterIdentity = 'speaker-meter';

/// ws:// or wss:// for the token server's http:// or https:// address.
Uri speakingUrl(String server, String room) {
  final base = Uri.parse(server);
  return base.replace(
    scheme: base.scheme == 'https' ? 'wss' : 'ws',
    path: '/ws',
    queryParameters: {'room': room},
  );
}

/// The identities in one message, or null for anything else.
Set<String>? parseSpeaking(Object? message) {
  if (message is! String) return null;
  try {
    final data = jsonDecode(message);
    final list = data is Map ? data['speaking'] : null;
    if (list is! List) return null;
    return list.whereType<String>().toSet();
  } on FormatException {
    return null;
  }
}

/// Wait before the next attempt: 1, 2, 4, 8 seconds, then 10.
Duration retryDelay(int attempt) => Duration(seconds: min(10, 1 << min(attempt, 4)));

/// Keeps [speaking] up to date while the call screen is open. While the
/// WebSocket is down the set is empty, so no tile shows a stale highlight.
class SpeakingFeed {
  SpeakingFeed({required this.server, required this.room, required this.passcode});

  final String server;
  final String room;
  final String passcode;
  final speaking = ValueNotifier<Set<String>>(const {});
  bool _closed = false;
  WebSocket? _socket;

  Future<void> start() async {
    var attempt = 0;
    while (!_closed) {
      try {
        final socket = await WebSocket.connect(
          speakingUrl(server, room).toString(),
          headers: {HttpHeaders.authorizationHeader: 'Bearer $passcode'},
        );
        _socket = socket;
        attempt = 0;
        await for (final message in socket) {
          final set = parseSpeaking(message);
          if (set != null) speaking.value = set;
        }
      } catch (e) {
        debugPrint('speaking feed: $e');
      }
      speaking.value = const {};
      if (!_closed) await Future<void>.delayed(retryDelay(attempt++));
    }
  }

  void close() {
    _closed = true;
    _socket?.close();
    speaking.value = const {};
  }
}
