// The live stage server's routes, as the app calls them (server/lib/app.ts).
// A viewer gets a random key at the first /api/join and sends it as
// `Authorization: Bearer <key>`; the host signs in with the passcode and
// sends the session the server signed. The app never sends a room, an
// identity or what a token allows: the server decides all three.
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

/// Where a viewer is, as the server has it.
enum ViewerState {
  audience,
  raised,
  stage;

  static ViewerState of(Object? value) =>
      ViewerState.values.firstWhere((s) => s.name == value, orElse: () => ViewerState.audience);
}

/// A raised hand or a guest on stage, as the host sees them.
class StageEntry {
  const StageEntry(this.id, this.name);
  final String id;
  final String name;
}

class ServerException implements Exception {
  const ServerException(this.message, [this.status]);
  final String message;
  final int? status;

  @override
  String toString() => message;
}

class StageServer {
  StageServer(this.base, {http.Client? client}) : _http = client ?? http.Client();

  final String base;
  final http.Client _http;

  /// The viewer's key, or the host's session.
  String? _bearer;

  Future<Map<String, dynamic>> _post(String path, [Map<String, Object?> payload = const {}]) async {
    final http.Response res;
    try {
      res = await _http.post(
        Uri.parse('$base$path'),
        headers: {'content-type': 'application/json', if (_bearer != null) 'authorization': 'Bearer $_bearer'},
        body: jsonEncode(payload),
      );
    } on Exception catch (e) {
      throw ServerException('Cannot reach the server at $base ($e)');
    }
    if (res.statusCode == 204) return const {};
    Map<String, dynamic> body;
    try {
      body = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      body = const {};
    }
    if (res.statusCode != 200) {
      throw ServerException(body['error'] as String? ?? 'The server answered ${res.statusCode}.', res.statusCode);
    }
    return body;
  }

  // --- Viewers --------------------------------------------------------------

  /// Starts watching: a view-only token, unless the host has brought you on stage.
  Future<(ViewerState, String)> join(String name) async {
    final b = await _post('/api/join', {'name': name});
    _bearer = b['key'] as String;
    return (ViewerState.of(b['state']), b['token'] as String);
  }

  /// Where you are now. Asking also tells the server the app is still open.
  Future<ViewerState> me() async => ViewerState.of((await _post('/api/me'))['state']);

  Future<ViewerState> hand(bool raised) async => ViewerState.of((await _post('/api/hand', {'raised': raised}))['state']);

  /// A token for what you are now: in the audience or on stage.
  Future<(ViewerState, String)> token() async {
    final b = await _post('/api/token');
    return (ViewerState.of(b['state']), b['token'] as String);
  }

  Future<void> leaveStage() => _post('/api/leave-stage');

  // --- The host -------------------------------------------------------------

  Future<void> hostSignIn(String passcode) async {
    _bearer = (await _post('/api/host/sign-in', {'passcode': passcode}))['session'] as String;
  }

  Future<String> hostToken() async => (await _post('/api/host/token'))['token'] as String;

  /// Raised hands, oldest first, and the guests on stage.
  Future<(List<StageEntry>, List<StageEntry>)> stage() async {
    final b = await _post('/api/host/stage');
    List<StageEntry> list(Object? l) => [
          for (final e in (l as List).cast<Map<String, dynamic>>()) StageEntry(e['id'] as String, e['name'] as String),
        ];
    return (list(b['hands']), list(b['stage']));
  }

  Future<void> bring(String viewerId) => _post('/api/host/bring', {'viewer': viewerId});

  Future<void> sendBack(String viewerId) => _post('/api/host/send-back', {'viewer': viewerId});
}
