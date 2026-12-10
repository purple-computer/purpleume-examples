import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:random_chat/chat_api.dart';

void main() {
  test('gets a key once, then sends it with every request', () async {
    final seen = <String>[];
    final server = RandomChatServer('http://server', client: MockClient((req) async {
      seen.add('${req.url.path} ${req.headers['authorization']}');
      return switch (req.url.path) {
        '/api/visitor' => http.Response('{"key":"u-00000000-0000-0000-0000-000000000000"}', 200),
        '/api/match' => http.Response('{"status":"waiting"}', 200),
        _ => http.Response('{"token":"t"}', 200),
      };
    }));
    expect(await server.match(), isA<Waiting>());
    expect(await server.match(), isA<Waiting>());
    expect(await server.token(), 't');
    expect(seen, [
      '/api/visitor null',
      '/api/match Bearer u-00000000-0000-0000-0000-000000000000',
      '/api/match Bearer u-00000000-0000-0000-0000-000000000000',
      '/api/token Bearer u-00000000-0000-0000-0000-000000000000',
    ]);
  });

  test('match answers: matched with a token, banned, slow', () async {
    var status = 200;
    var body = '{"status":"matched","token":"tok"}';
    final server = RandomChatServer('http://server', client: MockClient((req) async {
      if (req.url.path == '/api/visitor') return http.Response('{"key":"u-1"}', 200);
      return http.Response(body, status);
    }));
    expect(await server.match(), isA<Matched>().having((m) => m.token, 'token', 'tok'));
    status = 403;
    body = '{"status":"banned"}';
    expect(await server.match(), isA<Banned>());
    status = 429;
    expect(await server.match(), isA<Slow>());
    status = 500;
    body = '{"error":"Set PURPLEUME_API_SECRET (see .env.example)."}';
    await expectLater(server.match(), throwsA(isA<ServerException>().having((e) => e.message, 'message', contains('PURPLEUME_API_SECRET'))));
  });

  test('report sends nothing about the other person and says whether it went through', () async {
    final bodies = <String>[];
    var status = 204;
    final server = RandomChatServer('http://server', client: MockClient((req) async {
      if (req.url.path == '/api/visitor') return http.Response('{"key":"u-1"}', 200);
      bodies.add(req.body);
      if (req.url.path == '/api/match') return http.Response('{"status":"waiting"}', 200);
      return http.Response('', status);
    }));
    await server.match();
    expect(await server.report(), isTrue);
    status = 404;
    expect(await server.report(), isFalse);
    expect(bodies.every((b) => b.isEmpty), isTrue);
  });

  test('leave before any key asks nothing', () async {
    var asked = false;
    final server = RandomChatServer('http://server', client: MockClient((req) async {
      asked = true;
      return http.Response('', 204);
    }));
    await server.leave();
    expect(asked, isFalse);
  });

  test('a server that cannot be reached says where it looked', () async {
    final server = RandomChatServer('http://10.0.2.2:3001', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(server.match(), throwsA(isA<ServerException>().having((e) => e.message, 'message', contains('10.0.2.2:3001'))));
  });
}
