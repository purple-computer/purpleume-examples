import 'dart:convert';

import 'package:http/http.dart' as http;

/// An answer of the meeting server that was not a success, with its message.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

/// You in one meeting: the session the server sealed, which the app sends
/// back for every token. The server made the identity; the app cannot change
/// it.
class Attendee {
  const Attendee({required this.meetingId, required this.session, required this.identity, required this.name});
  final String meetingId;
  final String session;
  final String identity;
  final String name;
}

/// The meeting server's three routes. The API key secret stays on the
/// server; the app only gets connection tokens.
class MeetingApi {
  MeetingApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body, {String? bearer}) async {
    final http.Response res;
    try {
      res = await _client
          .post(
            Uri.parse('$baseUrl$path'),
            headers: {'content-type': 'application/json', if (bearer != null) 'authorization': 'Bearer $bearer'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 15));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the meeting server at $baseUrl ($e)');
    }
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      data = {};
    }
    if (res.statusCode != 200) {
      throw ApiException(res.statusCode, data['error'] as String? ?? 'The meeting server answered ${res.statusCode}');
    }
    return data;
  }

  /// A new meeting id. The passcode stands in for your sign-in.
  Future<String> createMeeting(String passcode) async =>
      (await _post('/api/meetings', {'passcode': passcode}))['id'] as String;

  /// Enters your name for a meeting; the server makes your identity.
  Future<Attendee> join(String meetingId, String name) async {
    final id = normalizeMeetingId(meetingId);
    final data = await _post('/api/meetings/${Uri.encodeComponent(id)}/join', {'name': name});
    return Attendee(
      meetingId: id,
      session: data['session'] as String,
      identity: data['identity'] as String,
      name: name.trim(),
    );
  }

  /// A connection token for the meeting's room, valid for ten minutes. The
  /// SDK calls this again when it reconnects.
  Future<String> token(Attendee me) async =>
      (await _post('/api/meetings/${Uri.encodeComponent(me.meetingId)}/token', {}, bearer: me.session))['token']
          as String;
}

/// A meeting id as people paste it: spaces and capitals do not matter.
String normalizeMeetingId(String text) => text.trim().toLowerCase();
