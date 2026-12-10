// The class server's routes, as the app calls them (server/lib/app.ts). The
// app keeps the session the server signs at /api/join and sends it back as
// `Authorization: Bearer <session>`. It never sends a room or an identity:
// the server takes both from the session.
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

enum Role { instructor, member }

/// What the server said no to, in its own words.
class ClassApiException implements Exception {
  const ClassApiException(this.message, [this.status]);
  final String message;
  final int? status;

  @override
  String toString() => message;
}

class ClassApi {
  ClassApi(this.base, {http.Client? client}) : _http = client ?? http.Client();

  final String base;
  final http.Client _http;
  String? _session;

  /// Your identity in the class, from the server.
  String? identity;
  Role role = Role.member;

  Future<Map<String, dynamic>> _post(String path, [Map<String, Object?> payload = const {}]) async {
    final http.Response res;
    try {
      res = await _http.post(
        Uri.parse('$base$path'),
        headers: {
          'content-type': 'application/json',
          if (_session != null) 'authorization': 'Bearer $_session',
        },
        body: jsonEncode(payload),
      );
    } on Exception catch (e) {
      throw ClassApiException('Cannot reach the class server at $base ($e)');
    }
    Map<String, dynamic> body;
    try {
      body = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      body = {};
    }
    if (res.statusCode != 200) {
      throw ClassApiException(body['error'] as String? ?? 'The class server answered ${res.statusCode}.', res.statusCode);
    }
    return body;
  }

  /// Joins a class. The passcode decides whether you lead it or take part.
  Future<void> join({required String className, required String name, required String passcode}) async {
    final b = await _post('/api/join', {'class': className, 'name': name, 'passcode': passcode});
    _session = b['session'] as String;
    identity = b['identity'] as String;
    role = b['role'] == 'instructor' ? Role.instructor : Role.member;
  }

  /// A connection token for the class: to join, and for the SDK's getToken.
  Future<String> token() async => (await _post('/api/token'))['token'] as String;

  /// The instructor mutes every member's microphone. Returns how many.
  Future<int> muteMembers() async => (await _post('/api/class/mute-members'))['muted'] as int;

  /// The instructor lifts the server's mute of one member's microphone.
  Future<void> unmute(String identity) => _post('/api/class/unmute', {'identity': identity});

  /// The instructor removes a member from the class.
  Future<void> remove(String identity) => _post('/api/class/remove', {'identity': identity});

  /// The instructor ends the class for everyone.
  Future<void> endClass() => _post('/api/class/end');
}
