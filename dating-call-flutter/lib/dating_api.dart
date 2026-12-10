// The dating call server's routes, as the app calls them (server/lib/app.ts).
// The app keeps the session the server signs at sign-in and sends it as
// `Authorization: Bearer <session>`. It sends a call's id and nothing else:
// the server decides who may call whom, the room, and the identity.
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

class User {
  const User(this.id, this.name);
  final String id;
  final String name;

  static User fromJson(Object? j) {
    final m = j as Map<String, dynamic>;
    return User(m['id'] as String, m['name'] as String);
  }
}

/// A call, from your side, as the server sees it.
class CallView {
  const CallView({
    required this.id,
    required this.state,
    required this.reason,
    required this.incoming,
    required this.peer,
    required this.endedByMe,
  });

  /// Also the name of the call's room.
  final String id;

  /// `ringing`, `active` or `ended`.
  final String state;

  /// Why it ended: `canceled`, `declined`, `missed`, `hung_up`, `lost`,
  /// `reported` or `moderation`.
  final String? reason;
  final bool incoming;
  final User peer;
  final bool endedByMe;

  static CallView? fromJson(Object? j) {
    if (j is! Map<String, dynamic>) return null;
    return CallView(
      id: j['id'] as String,
      state: j['state'] as String,
      reason: j['reason'] as String?,
      incoming: j['direction'] == 'incoming',
      peer: User.fromJson(j['peer']),
      endedByMe: j['endedByMe'] == true,
    );
  }
}

class ServerException implements Exception {
  const ServerException(this.message, [this.status]);
  final String message;
  final int? status;

  @override
  String toString() => message;
}

class DatingServer {
  DatingServer(this.base, {http.Client? client}) : _http = client ?? http.Client();

  final String base;
  final http.Client _http;
  String? _session;

  Future<Map<String, dynamic>> _send(String method, String path, [Map<String, Object?>? payload]) async {
    final http.Response res;
    final headers = {
      'content-type': 'application/json',
      if (_session != null) 'authorization': 'Bearer $_session',
    };
    try {
      final uri = Uri.parse('$base$path');
      res = method == 'GET'
          ? await _http.get(uri, headers: headers)
          : await _http.post(uri, headers: headers, body: jsonEncode(payload ?? const {}));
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

  /// The stand-in sign-in: be Alex or Sam. Returns you and your matches.
  Future<(User, List<User>)> signIn(String userId) async {
    final b = await _send('POST', '/api/sign-in', {'user': userId});
    _session = b['session'] as String;
    return (User.fromJson(b['user']), [for (final m in b['matches'] as List) User.fromJson(m)]);
  }

  /// Your latest call, and a note to the server that you are still here.
  Future<CallView?> poll() async => CallView.fromJson((await _send('GET', '/api/call'))['call']);

  /// Rings one of your matches.
  Future<CallView?> call(String to) async => CallView.fromJson((await _send('POST', '/api/call', {'to': to}))['call']);

  Future<CallView?> accept(String id) async => CallView.fromJson((await _send('POST', '/api/call/accept', {'id': id}))['call']);

  /// Cancel, decline or hang up: the server picks which from the call's state.
  Future<CallView?> end(String id) async => CallView.fromJson((await _send('POST', '/api/call/end', {'id': id}))['call']);

  /// A token for the room of an answered call: to join, and for getToken.
  Future<String> token(String id) async => (await _send('POST', '/api/token', {'id': id}))['token'] as String;

  /// Reports the other person in the call. The server removes them.
  Future<void> report(String id) => _send('POST', '/api/report', {'id': id});
}
