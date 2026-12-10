// The meet-and-greet server: tickets, the queue, and tokens.
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:http/http.dart' as http;

import 'models.dart';

/// Where the server in server/ runs. The Android emulator reaches your
/// computer as 10.0.2.2, the iOS Simulator as 127.0.0.1. For phones, build
/// with `--dart-define=MEET_SERVER=https://your-server.example.com`.
String defaultServer() {
  const configured = String.fromEnvironment('MEET_SERVER');
  if (configured.isNotEmpty) return configured;
  return Platform.isAndroid ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
}

/// An error the server answered with, in its own words.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => message;
}

class MeetApi {
  MeetApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

  /// Sent as `Authorization: Bearer`: the ticket code for a fan, the session
  /// from [signIn] for the talent and the staff.
  String? bearer;

  Future<Map<String, dynamic>> _send(String method, String path, [Map<String, dynamic>? body]) async {
    final headers = {'content-type': 'application/json', if (bearer != null) 'authorization': 'Bearer $bearer'};
    final uri = Uri.parse('$baseUrl$path');
    final http.Response res;
    try {
      res = method == 'GET'
          ? await _client.get(uri, headers: headers)
          : await _client.post(uri, headers: headers, body: jsonEncode(body ?? const {}));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the server at $baseUrl ($e)');
    }
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      data = {'error': 'The server answered ${res.statusCode}'};
    }
    if (res.statusCode != 200) throw ApiException(res.statusCode, data['error'] as String? ?? 'error ${res.statusCode}');
    return data;
  }

  // The fan's side.

  /// Joins the queue with a ticket code; the app keeps the code from then on.
  Future<void> redeem(String code, String name) async {
    await _send('POST', '/api/redeem', {'code': code, 'name': name});
    bearer = code;
  }

  /// The fan's place in the queue, or their turn. Each poll moves the event on.
  Future<Turn> turn() async => Turn.fromJson(await _send('GET', '/api/turn'));

  /// The fan's token, only during their turn.
  Future<String> fanToken() async => (await _send('POST', '/api/token'))['token'] as String;

  // The talent's and the staff's side.

  Future<void> signIn(String passcode) async {
    bearer = (await _send('POST', '/api/host', {'passcode': passcode}))['session'] as String;
  }

  Future<HostState> state() async => HostState.fromJson(await _send('GET', '/api/host/state'));

  Future<String> talentToken() async => (await _send('POST', '/api/host/token'))['token'] as String;

  Future<List<Ticket>> tickets() async =>
      [for (final t in (await _send('GET', '/api/host/tickets'))['tickets'] as List) Ticket.fromJson(t as Map<String, dynamic>)];

  Future<void> issue(int count, int turnSeconds) => _send('POST', '/api/host/tickets', {'count': count, 'turnSeconds': turnSeconds});

  /// `pause`, `resume`, or `end` (the current turn, now).
  Future<void> control(String action) => _send('POST', '/api/host/control', {'action': action});
}
