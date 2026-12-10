// The online class server's routes, as the app calls them
// (server/lib/app.ts). The app keeps the session id the server gives at
// /api/teacher or /api/join and sends it as `Authorization: Bearer <id>`.
// It never sends a room, an identity or what its token allows.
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

/// What /api/me says about a student.
class StudentState {
  const StudentState({required this.allowed, required this.raised, required this.ended});
  final bool allowed;
  final bool raised;
  final bool ended;
}

class ServerException implements Exception {
  const ServerException(this.message, [this.status]);
  final String message;
  final int? status;

  @override
  String toString() => message;
}

class ClassServer {
  ClassServer(this.base, {http.Client? client}) : _http = client ?? http.Client();

  final String base;
  final http.Client _http;
  String? _session;

  /// The class code, to give to the students.
  String code = '';

  /// Your identity in the room, from the server.
  String identity = '';

  Future<Map<String, dynamic>> _send(String method, String path, [Map<String, Object?> payload = const {}]) async {
    final http.Response res;
    final headers = {'content-type': 'application/json', if (_session != null) 'authorization': 'Bearer $_session'};
    try {
      final uri = Uri.parse('$base$path');
      res = method == 'GET'
          ? await _http.get(uri, headers: headers)
          : await _http.post(uri, headers: headers, body: jsonEncode(payload));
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

  void _keep(Map<String, dynamic> b) {
    _session = b['session'] as String;
    code = b['code'] as String;
    identity = b['identity'] as String;
  }

  /// The teacher starts a class. The server makes the code and the room.
  Future<void> startClass(String passcode) async => _keep(await _send('POST', '/api/teacher', {'passcode': passcode}));

  /// A student joins with the class code and their name.
  Future<void> join(String code, String name) async => _keep(await _send('POST', '/api/join', {'code': code, 'name': name}));

  /// A token for the class, with what the teacher allows you now.
  Future<String> token() async => (await _send('POST', '/api/token'))['token'] as String;

  /// Whether the teacher lets you speak, and whether the class still goes on.
  Future<StudentState> me() async {
    final b = await _send('GET', '/api/me');
    return StudentState(allowed: b['allowed'] == true, raised: b['raised'] == true, ended: b['ended'] == true);
  }

  Future<void> hand(bool raised) => _send('POST', '/api/hand', {'raised': raised});

  /// The teacher: the student identities with a hand up.
  Future<List<String>> hands() async => ((await _send('GET', '/api/hands'))['hands'] as List).cast<String>();

  /// The teacher lets a student speak, or stops them.
  Future<void> speak(String identity, bool allowed) => _send('POST', '/api/speak', {'identity': identity, 'allowed': allowed});

  Future<void> endClass() => _send('POST', '/api/end');

  Future<void> leave() => _send('POST', '/api/leave');
}
