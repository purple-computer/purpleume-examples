// Asks the token server (server/) for a connection token, and again whenever
// the SDK reconnects and needs a fresh one (ConnectOptions.getToken).
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// The token server. Build with `--dart-define=TOKEN_SERVER=https://...` for
/// a deployed one. Without it: the Android emulator reaches your computer at
/// 10.0.2.2, the iOS Simulator at 127.0.0.1.
String tokenServerUrl([TargetPlatform? platform]) {
  const fromBuild = String.fromEnvironment('TOKEN_SERVER');
  if (fromBuild.isNotEmpty) return fromBuild;
  return (platform ?? defaultTargetPlatform) == TargetPlatform.android
      ? 'http://10.0.2.2:3001'
      : 'http://127.0.0.1:3001';
}

/// A refusal from the token server, or a network error on the way there.
class TokenException implements Exception {
  const TokenException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// One person in one room. The first answer carries a "seat"; later requests
/// send it back, so a reconnect stays the same participant.
class TokenClient {
  TokenClient({
    required this.baseUrl,
    required this.passcode,
    required this.room,
    required this.name,
    http.Client? client,
  }) : _client = client ?? http.Client();

  final String baseUrl;
  final String passcode;
  final String room;
  final String name;
  final http.Client _client;
  String? _seat;

  /// A new token for [room]. Throws [TokenException].
  Future<String> fetch() async {
    final http.Response res;
    try {
      res = await _client
          .post(
            Uri.parse('$baseUrl/api/token'),
            headers: {'authorization': 'Bearer $passcode', 'content-type': 'application/json'},
            body: jsonEncode({'room': room, 'name': name, 'seat': ?_seat}),
          )
          .timeout(const Duration(seconds: 10));
    } catch (e) {
      throw TokenException('Could not reach the token server at $baseUrl ($e)');
    }
    Map<String, dynamic> body;
    try {
      body = jsonDecode(res.body) as Map<String, dynamic>;
    } catch (_) {
      body = const {};
    }
    if (res.statusCode != 200 || body['token'] is! String) {
      throw TokenException('${body['error'] ?? 'HTTP ${res.statusCode}'}');
    }
    _seat = body['seat'] as String?;
    return body['token'] as String;
  }
}
