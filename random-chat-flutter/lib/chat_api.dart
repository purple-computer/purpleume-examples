// The random chat server's routes, as the app calls them (server/lib/app.ts).
// The server tells visitors apart by a random key it hands out once; the app
// keeps it and sends it as `Authorization: Bearer <key>`. The app never sends
// a room or an identity, and nothing about the person it reports: the server
// knows who that is from the match.
//
// This file imports no Flutter widgets, so the tests run it with a fake
// http.Client.
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// The server in server/. The Android emulator reaches your computer at
/// 10.0.2.2, the iOS Simulator at 127.0.0.1. Build with
/// `--dart-define=SERVER_URL=https://...` for your deployed server.
String serverUrl() {
  const fromBuild = String.fromEnvironment('SERVER_URL');
  if (fromBuild.isNotEmpty) return fromBuild;
  return defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
}

/// What /api/match answered.
sealed class MatchAnswer {
  const MatchAnswer();
}

/// Nobody else is searching yet: ask again in a second.
final class Waiting extends MatchAnswer {
  const Waiting();
}

/// Paired: a token for the new room of the two.
final class Matched extends MatchAnswer {
  const Matched(this.token);
  final String token;
}

/// Reported or flagged: out of matching for a day.
final class Banned extends MatchAnswer {
  const Banned();
}

/// Too many requests: wait a few seconds and ask again.
final class Slow extends MatchAnswer {
  const Slow();
}

class ServerException implements Exception {
  const ServerException(this.message, [this.status]);
  final String message;
  final int? status;

  @override
  String toString() => message;
}

class RandomChatServer {
  RandomChatServer(this.base, {http.Client? client}) : _http = client ?? http.Client();

  final String base;
  final http.Client _http;
  String? _key;

  Future<http.Response> _post(String path) async {
    try {
      return await _http.post(
        Uri.parse('$base$path'),
        headers: {'accept': 'application/json', if (_key != null) 'authorization': 'Bearer $_key'},
      );
    } on Exception catch (e) {
      throw ServerException('Cannot reach the server at $base ($e)');
    }
  }

  Map<String, dynamic> _body(http.Response res) {
    try {
      return jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      return {};
    }
  }

  Never _fail(http.Response res) =>
      throw ServerException(_body(res)['error'] as String? ?? 'The server answered ${res.statusCode}.', res.statusCode);

  /// Gets a visitor key once, the first time the app needs one.
  Future<void> _ensureKey() async {
    if (_key != null) return;
    final res = await _post('/api/visitor');
    if (res.statusCode != 200) _fail(res);
    _key = _body(res)['key'] as String;
  }

  /// Joins the queue, or answers with a token once someone is paired with us.
  Future<MatchAnswer> match() async {
    await _ensureKey();
    final res = await _post('/api/match');
    if (res.statusCode == 403) return const Banned();
    if (res.statusCode == 429) return const Slow();
    if (res.statusCode != 200) _fail(res);
    final body = _body(res);
    final token = body['token'];
    return body['status'] == 'matched' && token is String ? Matched(token) : const Waiting();
  }

  /// A fresh token for the current match, for the SDK's getToken.
  Future<String> token() async {
    final res = await _post('/api/token');
    if (res.statusCode != 200) _fail(res);
    return _body(res)['token'] as String;
  }

  /// Out of the queue and out of the current match.
  Future<void> leave() async {
    if (_key == null) return;
    await _post('/api/leave');
  }

  /// Reports the person we are paired with. True when it went through.
  Future<bool> report() async => (await _post('/api/report')).statusCode == 204;
}
