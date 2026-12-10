// Asks the token server (server/) for a connection token. The API key secret
// stays on the server; the app sends the passcode, the room and a name.
import 'dart:convert';
import 'dart:io';

/// The token server. Build with `--dart-define=TOKEN_SERVER=https://...` for
/// your deployed server. By default: your computer, which the Android
/// emulator reaches as 10.0.2.2 and the iOS Simulator as 127.0.0.1.
String tokenServer() {
  const defined = String.fromEnvironment('TOKEN_SERVER');
  if (defined.isNotEmpty) return defined;
  return Platform.isAndroid ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
}

class TokenException implements Exception {
  const TokenException(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Fetches tokens for one room. Keeps the seat of the first answer, so a
/// fresh token for a reconnection is for the same participant.
class TokenClient {
  TokenClient({required this.server, required this.passcode, required this.room, required this.name});

  final String server;
  final String passcode;
  final String room;
  final String name;
  String? _seat;

  /// True when the server took the passcode as a host's (HOST_PASSCODE).
  bool host = false;

  /// Pass this as `getToken` too: the SDK calls it when it needs a fresh token.
  Future<String> fetch() async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.postUrl(Uri.parse('$server/api/token'));
      req.headers
        ..contentType = ContentType.json
        ..set(HttpHeaders.authorizationHeader, 'Bearer $passcode');
      req.write(jsonEncode({'room': room, 'name': name, 'seat': ?_seat}));
      final res = await req.close();
      final answer = readTokenAnswer(res.statusCode, await res.transform(utf8.decoder).join());
      _seat = answer.seat;
      host = answer.host;
      return answer.token;
    } on SocketException catch (e) {
      throw TokenException('Cannot reach the token server at $server (${e.osError?.message ?? e.message})');
    } finally {
      client.close();
    }
  }

  /// A host mutes (or lets speak again) one source of another participant,
  /// through the server's /api/mute and the REST API.
  Future<void> mute(String identity, String source, bool muted) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.postUrl(Uri.parse('$server/api/mute'));
      req.headers
        ..contentType = ContentType.json
        ..set(HttpHeaders.authorizationHeader, 'Bearer $passcode');
      req.write(jsonEncode({'room': room, 'identity': identity, 'source': source, 'muted': muted}));
      final res = await req.close();
      final body = await res.transform(utf8.decoder).join();
      if (res.statusCode != 204) throw serverError(res.statusCode, body);
    } on SocketException catch (e) {
      throw TokenException('Cannot reach the token server at $server (${e.osError?.message ?? e.message})');
    } finally {
      client.close();
    }
  }
}

/// The token and the seat from the server's answer, or a [TokenException]
/// with the server's words.
({String token, String seat, bool host}) readTokenAnswer(int status, String body) {
  if (status != 200) throw serverError(status, body);
  final map = _json(body);
  final token = map['token'];
  final seat = map['seat'];
  if (token is! String || seat is! String) throw const TokenException('Token server: unexpected answer');
  return (token: token, seat: seat, host: map['host'] == true);
}

/// The server's `{"error": "..."}` as an exception.
TokenException serverError(int status, String body) =>
    TokenException('Token server: ${_json(body)['error'] ?? 'HTTP $status'}');

Map<String, dynamic> _json(String body) {
  try {
    final data = jsonDecode(body);
    return data is Map<String, dynamic> ? data : const {};
  } on FormatException {
    return const {};
  }
}
