import 'dart:convert';

import 'package:http/http.dart' as http;

/// An answer of the server that was not a success, with its message.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

/// A talk with someone in it now.
class LiveTalk {
  const LiveTalk({required this.id, required this.topic, required this.speakers, required this.listeners});
  final String id;
  final String topic;
  final List<String> speakers;
  final int listeners;

  static LiveTalk fromJson(Map<String, dynamic> j) => LiveTalk(
        id: j['id'] as String,
        topic: j['topic'] as String,
        speakers: [for (final s in j['speakers'] as List) s as String],
        listeners: j['listeners'] as int,
      );
}

/// A raised hand the host sees.
class Hand {
  const Hand(this.identity, this.name);
  final String identity;
  final String name;
}

/// What the server keeps for a listener: an invitation to the stage, being
/// sent back to the audience, and the hand.
class ListenerState {
  const ListenerState({this.invite, this.audience = false, this.hand = false});
  final String? invite;
  final bool audience;
  final bool hand;
}

/// A token and the role the server gave with it.
class TalkToken {
  const TalkToken(this.token, this.role);
  final String token;
  final String role;
}

/// The server's routes. The API key secret stays on the server. Raised hands
/// and invitations go through it because the Flutter SDK has no room
/// messages.
class TalksApi {
  TalksApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

  Future<Map<String, dynamic>> _send(String method, String path, {String? bearer, Map<String, dynamic>? body}) async {
    final http.Response res;
    try {
      final req = http.Request(method, Uri.parse('$baseUrl$path'))..headers['content-type'] = 'application/json';
      if (bearer != null) req.headers['authorization'] = 'Bearer $bearer';
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await _client.send(req)).timeout(const Duration(seconds: 15));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the server at $baseUrl ($e)');
    }
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      data = {};
    }
    if (res.statusCode != 200) throw ApiException(res.statusCode, data['error'] as String? ?? 'The server answered ${res.statusCode}');
    return data;
  }

  Future<List<LiveTalk>> liveTalks() async =>
      [for (final t in (await _send('GET', '/api/talks'))['talks'] as List) LiveTalk.fromJson(t as Map<String, dynamic>)];

  /// The host's sign-in. The passcode stands in for your sign-in.
  Future<String> hostSignIn(String passcode) async =>
      (await _send('POST', '/api/host/sign-in', body: {'passcode': passcode}))['session'] as String;

  Future<String> newTalk(String host) async => (await _send('POST', '/api/talks', bearer: host))['id'] as String;

  /// Enters a name for a talk; the server makes the identity.
  Future<String> listen(String talkId, String name) async =>
      (await _send('POST', '/api/talks/$talkId/listen', body: {'name': name}))['session'] as String;

  /// The token for your role. With an invitation of the host, a speaker's.
  Future<TalkToken> token(String talkId, String session, {String? invite, String? topic}) async {
    final data = await _send('POST', '/api/talks/$talkId/token',
        bearer: session, body: {'invite': ?invite, 'topic': ?topic});
    return TalkToken(data['token'] as String, data['role'] as String);
  }

  Future<void> setHand(String talkId, String session, bool up) =>
      _send('POST', '/api/talks/$talkId/hand', bearer: session, body: {'up': up});

  Future<ListenerState> me(String talkId, String session) async {
    final data = await _send('GET', '/api/talks/$talkId/me', bearer: session);
    return ListenerState(invite: data['invite'] as String?, audience: data['audience'] == true, hand: data['hand'] == true);
  }

  Future<List<Hand>> hands(String talkId, String host) async => [
        for (final h in (await _send('GET', '/api/talks/$talkId/hands', bearer: host))['hands'] as List)
          Hand(h['identity'] as String, h['name'] as String),
      ];

  /// The host's actions: `invite`, `audience`, `mute` (with muted) and
  /// `remove` (with ban).
  Future<void> act(String talkId, String host, String action, String identity, {bool? muted, bool? ban}) =>
      _send('POST', '/api/talks/$talkId/$action',
          bearer: host, body: {'identity': identity, 'muted': ?muted, 'ban': ?ban});
}
