import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:live_stage/stage_api.dart';

void main() {
  test('a viewer keeps the key from join and sends it from then on', () async {
    final seen = <String>[];
    final server = StageServer('http://server', client: MockClient((req) async {
      seen.add('${req.url.path} ${req.headers['authorization']} ${req.body}');
      return switch (req.url.path) {
        '/api/join' => http.Response(jsonEncode({'key': 'v-1', 'state': 'audience', 'token': 'watch'}), 200),
        '/api/hand' => http.Response('{"state":"raised"}', 200),
        '/api/me' => http.Response('{"state":"stage"}', 200),
        _ => http.Response(jsonEncode({'state': 'stage', 'token': 'publish'}), 200),
      };
    }));
    final (state, token) = await server.join('Ann');
    expect(state, ViewerState.audience);
    expect(token, 'watch');
    expect(await server.hand(true), ViewerState.raised);
    expect(await server.me(), ViewerState.stage);
    expect((await server.token()).$2, 'publish');
    expect(seen, [
      '/api/join null {"name":"Ann"}',
      '/api/hand Bearer v-1 {"raised":true}',
      '/api/me Bearer v-1 {}',
      '/api/token Bearer v-1 {}',
    ]);
  });

  test('the host signs in, then lists hands and brings a viewer on stage', () async {
    final seen = <String>[];
    final server = StageServer('http://server', client: MockClient((req) async {
      seen.add('${req.url.path} ${req.headers['authorization']} ${req.body}');
      return switch (req.url.path) {
        '/api/host/sign-in' => http.Response('{"session":"s.m"}', 200),
        '/api/host/stage' => http.Response(
            jsonEncode({
              'hands': [
                {'id': 'v-1', 'name': 'Ann'},
              ],
              'stage': <Object>[],
            }),
            200),
        _ => http.Response('', 204),
      };
    }));
    await server.hostSignIn('host passcode 123');
    final (hands, stage) = await server.stage();
    expect(hands.single.name, 'Ann');
    expect(stage, isEmpty);
    await server.bring('v-1');
    expect(seen.last, '/api/host/bring Bearer s.m {"viewer":"v-1"}');
  });

  test("the server's refusal becomes the message", () async {
    final server = StageServer('http://server', client: MockClient((req) async => http.Response('{"error":"wrong passcode"}', 403)));
    await expectLater(server.hostSignIn('nope'), throwsA(isA<ServerException>().having((e) => e.message, 'message', 'wrong passcode')));
  });

  test('a server that cannot be reached says where it looked', () async {
    final server = StageServer('http://10.0.2.2:3001', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(server.join('Ann'), throwsA(isA<ServerException>().having((e) => e.message, 'message', contains('10.0.2.2:3001'))));
  });
}
