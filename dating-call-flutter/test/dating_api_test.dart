import 'dart:convert';

import 'package:dating_call/dating_api.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const ringing = {
  'id': 'call-1',
  'state': 'ringing',
  'reason': null,
  'direction': 'incoming',
  'peer': {'id': 'alex', 'name': 'Alex'},
  'endedByMe': false,
};

void main() {
  test('signs in, keeps the session and sends it with every request', () async {
    final seen = <String>[];
    final server = DatingServer('http://server', client: MockClient((req) async {
      seen.add('${req.method} ${req.url.path} ${req.headers['authorization']} ${req.body}');
      return switch (req.url.path) {
        '/api/sign-in' => http.Response(
            jsonEncode({
              'session': 's.m',
              'user': {'id': 'sam', 'name': 'Sam'},
              'matches': [
                {'id': 'alex', 'name': 'Alex'},
              ],
            }),
            200),
        '/api/call' => http.Response(jsonEncode({'call': ringing}), 200),
        _ => http.Response(jsonEncode({'token': 'tok'}), 200),
      };
    }));
    final (me, matches) = await server.signIn('sam');
    expect(me.name, 'Sam');
    expect(matches.single.id, 'alex');
    final call = await server.poll();
    expect(call?.incoming, isTrue);
    expect(call?.peer.name, 'Alex');
    expect(await server.token('call-1'), 'tok');
    expect(seen, [
      'POST /api/sign-in null {"user":"sam"}',
      'GET /api/call Bearer s.m ',
      'POST /api/token Bearer s.m {"id":"call-1"}',
    ]);
  });

  test('no call is null', () async {
    final server = DatingServer('http://server', client: MockClient((req) async => http.Response('{"call":null}', 200)));
    expect(await server.poll(), isNull);
  });

  test("the server's refusal becomes the message", () async {
    final server = DatingServer('http://server', client: MockClient((req) async => http.Response('{"error":"busy"}', 409)));
    await expectLater(server.call('alex'), throwsA(isA<ServerException>().having((e) => e.message, 'message', 'busy').having((e) => e.status, 'status', 409)));
  });

  test('a report answers 204 with no body', () async {
    final server = DatingServer('http://server', client: MockClient((req) async => http.Response('', 204)));
    await server.report('call-1');
  });

  test('a server that cannot be reached says where it looked', () async {
    final server = DatingServer('http://10.0.2.2:3001', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(server.poll(), throwsA(isA<ServerException>().having((e) => e.message, 'message', contains('10.0.2.2:3001'))));
  });
}
