// What the app reads from the voice chat server, and what to do when the
// stranger goes. Plain Dart, no widgets, so the tests can check it without a
// device.
import 'dart:convert';

/// One answer of POST /api/match.
class MatchResult {
  const MatchResult({required this.status, this.token, this.nickname, this.colour});
  factory MatchResult.fromJson(Map<String, dynamic> j) => MatchResult(
        status: j['status'] as String,
        token: j['token'] as String?,
        nickname: j['nickname'] as String?,
        colour: j['colour'] as String?,
      );

  /// `waiting`, `matched` or `banned`.
  final String status;
  final String? token;

  /// Your own nickname in this call: the stranger sees it.
  final String? nickname;
  final String? colour;

  bool get matched => status == 'matched' && token != null;
}

/// `#d9480f` as a Flutter colour value (0xffd9480f). Grey for anything else.
int colourValue(String? hex) {
  final m = RegExp(r'^#([0-9a-fA-F]{6})$').firstMatch(hex ?? '');
  return m == null ? 0xff868e96 : 0xff000000 | int.parse(m.group(1)!, radix: 16);
}

/// The stranger's colour, from the token's metadata the server wrote.
String? colourOfMetadata(String? metadata) {
  if (metadata == null || metadata.isEmpty) return null;
  try {
    final m = jsonDecode(metadata);
    return m is Map && m['colour'] is String ? m['colour'] as String : null;
  } on FormatException {
    return null;
  }
}

/// What the app does when the stranger leaves the room.
enum AfterLeft { searchAgain, waitForReturn }

/// `timeout`: their network dropped, they may come back within seconds.
/// Anything else (`left`, `kicked`, `banned`, ...): look for someone new.
AfterLeft afterLeft(String? reason) => reason == 'timeout' ? AfterLeft.waitForReturn : AfterLeft.searchAgain;

/// How long the app waits for a stranger whose network dropped.
const returnWindow = Duration(seconds: 20);
