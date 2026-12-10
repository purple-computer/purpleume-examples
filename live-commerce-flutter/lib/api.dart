// The show's server: join, tokens, the feed, Show now, comments, Buy.
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:http/http.dart' as http;

import 'models.dart';

/// Where the server in server/ runs. The Android emulator reaches your
/// computer as 10.0.2.2, the iOS Simulator as 127.0.0.1. For phones, build
/// with `--dart-define=SHOW_SERVER=https://your-server.example.com`.
String defaultServer() {
  const configured = String.fromEnvironment('SHOW_SERVER');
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

class ShowApi {
  ShowApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

  /// Set by [join]; sent as `Authorization: Bearer` from then on.
  Session? session;

  Future<Map<String, dynamic>> _send(String method, String path, [Map<String, dynamic>? body]) async {
    final headers = {
      'content-type': 'application/json',
      if (session != null) 'authorization': 'Bearer ${session!.value}',
    };
    final uri = Uri.parse('$baseUrl$path');
    final http.Response res;
    try {
      res = method == 'GET'
          ? await _client.get(uri, headers: headers)
          : await _client.post(uri, headers: headers, body: jsonEncode(body ?? const {}));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the show server at $baseUrl ($e)');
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

  /// With the host passcode you host; without one you watch.
  Future<Session> join(String name, {String passcode = ''}) async {
    final s = Session.fromJson(await _send('POST', '/api/join', {'name': name, if (passcode.isNotEmpty) 'passcode': passcode}));
    session = s;
    return s;
  }

  /// A connection token for the show's room. Also the SDK's getToken, when it reconnects.
  Future<String> token() async => (await _send('POST', '/api/token'))['token'] as String;

  /// The card, the pin, the comments after [after], and whether the show ended.
  Future<Feed> feed({int after = 0}) async => Feed.fromJson(await _send('GET', '/api/feed?after=$after'));

  Future<ProductCard> show(String productId) async =>
      ProductCard.fromJson((await _send('POST', '/api/show', {'productId': productId}))['card'] as Map<String, dynamic>);

  Future<Comment> comment(String text) async =>
      Comment.fromJson((await _send('POST', '/api/comment', {'text': text}))['comment'] as Map<String, dynamic>);

  Future<void> pin(int commentId) => _send('POST', '/api/pin', {'commentId': commentId});

  /// Returns the order id. A demo: in your app, this starts your checkout.
  Future<String> buy(String productId) async =>
      ((await _send('POST', '/api/buy', {'productId': productId}))['order'] as Map<String, dynamic>)['id'] as String;

  Future<void> endShow() => _send('POST', '/api/end');
}
