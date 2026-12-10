import 'dart:convert';

import 'package:connection_quality/token.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('sends the passcode as a Bearer header and the room and name as JSON', () async {
    late http.Request seen;
    final client = TokenClient(
      baseUrl: 'http://10.0.2.2:3001',
      passcode: 'correct horse battery',
      room: 'quality-demo',
      name: 'Ada',
      client: MockClient((req) async {
        seen = req;
        return http.Response(jsonEncode({'token': 'tok-1', 'seat': 'seat-1'}), 200);
      }),
    );
    expect(await client.fetch(), 'tok-1');
    expect(seen.method, 'POST');
    expect(seen.url.toString(), 'http://10.0.2.2:3001/api/token');
    expect(seen.headers['authorization'], 'Bearer correct horse battery');
    expect(jsonDecode(seen.body), {'room': 'quality-demo', 'name': 'Ada'});
  });

  test('sends the seat back for a fresh token, so a reconnect is the same person', () async {
    final bodies = <Map<String, dynamic>>[];
    final client = TokenClient(
      baseUrl: 'http://x',
      passcode: 'p',
      room: 'r-1',
      name: 'Ada',
      client: MockClient((req) async {
        bodies.add(jsonDecode(req.body) as Map<String, dynamic>);
        return http.Response(jsonEncode({'token': 't', 'seat': 'seat-1'}), 200);
      }),
    );
    await client.fetch();
    await client.fetch();
    expect(bodies[0].containsKey('seat'), isFalse);
    expect(bodies[1]['seat'], 'seat-1');
  });

  test("a refusal throws the server's error", () async {
    final client = TokenClient(
      baseUrl: 'http://x',
      passcode: 'wrong',
      room: 'r-1',
      name: 'Ada',
      client: MockClient((_) async => http.Response(jsonEncode({'error': 'wrong passcode'}), 401)),
    );
    expect(client.fetch(), throwsA(isA<TokenException>().having((e) => e.message, 'message', 'wrong passcode')));
  });

  test('a body that is not JSON, or a network error, throws TokenException', () async {
    final html = TokenClient(
      baseUrl: 'http://x',
      passcode: 'p',
      room: 'r-1',
      name: 'Ada',
      client: MockClient((_) async => http.Response('<html>Bad gateway</html>', 502)),
    );
    expect(html.fetch(), throwsA(isA<TokenException>().having((e) => e.message, 'message', 'HTTP 502')));
    final down = TokenClient(
      baseUrl: 'http://x',
      passcode: 'p',
      room: 'r-1',
      name: 'Ada',
      client: MockClient((_) async => throw http.ClientException('Connection refused')),
    );
    expect(down.fetch(), throwsA(isA<TokenException>()));
  });

  test('the emulator reaches the computer at 10.0.2.2, the simulator at 127.0.0.1', () {
    expect(tokenServerUrl(TargetPlatform.android), 'http://10.0.2.2:3001');
    expect(tokenServerUrl(TargetPlatform.iOS), 'http://127.0.0.1:3001');
  });
}
