import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:online_class/class_api.dart';

void main() {
  test('a student joins, keeps the session and the code, and asks with it', () async {
    final seen = <String>[];
    final server = ClassServer('http://server', client: MockClient((req) async {
      seen.add('${req.method} ${req.url.path} ${req.headers['authorization']} ${req.body}');
      return switch (req.url.path) {
        '/api/join' => http.Response(jsonEncode({'session': 'sid', 'code': 'K7MQ2D', 'identity': 's-1'}), 200),
        '/api/me' => http.Response(jsonEncode({'role': 'student', 'code': 'K7MQ2D', 'allowed': true, 'raised': false}), 200),
        '/api/hand' => http.Response('', 204),
        _ => http.Response('{"token":"tok"}', 200),
      };
    }));
    await server.join('k7mq2d', 'Ann');
    expect(server.code, 'K7MQ2D');
    expect(server.identity, 's-1');
    await server.hand(true);
    final me = await server.me();
    expect(me.allowed, isTrue);
    expect(me.ended, isFalse);
    expect(await server.token(), 'tok');
    expect(seen, [
      'POST /api/join null {"code":"k7mq2d","name":"Ann"}',
      'POST /api/hand Bearer sid {"raised":true}',
      'GET /api/me Bearer sid ',
      'POST /api/token Bearer sid {}',
    ]);
  });

  test('the teacher reads the hands and lets a student speak', () async {
    final seen = <String>[];
    final server = ClassServer('http://server', client: MockClient((req) async {
      seen.add('${req.url.path} ${req.body}');
      return switch (req.url.path) {
        '/api/teacher' => http.Response(jsonEncode({'session': 't', 'code': 'K7MQ2D', 'identity': 'teacher'}), 200),
        '/api/hands' => http.Response('{"hands":["s-1"]}', 200),
        _ => http.Response('{"allowed":true}', 200),
      };
    }));
    await server.startClass('teacher pass');
    expect(await server.hands(), ['s-1']);
    await server.speak('s-1', true);
    expect(seen.last, '/api/speak {"identity":"s-1","allowed":true}');
  });

  test('an ended class says so', () async {
    final server = ClassServer('http://server', client: MockClient((req) async => http.Response('{"role":null,"ended":true}', 200)));
    expect((await server.me()).ended, isTrue);
  });

  test("the server's refusal becomes the message", () async {
    final server = ClassServer('http://server', client: MockClient((req) async => http.Response('{"error":"no class with this code"}', 404)));
    await expectLater(server.join('ZZZZZZ', 'Ann'), throwsA(isA<ServerException>().having((e) => e.message, 'message', 'no class with this code')));
  });

  test('a server that cannot be reached says where it looked', () async {
    final server = ClassServer('http://10.0.2.2:3001', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(server.token(), throwsA(isA<ServerException>().having((e) => e.message, 'message', contains('10.0.2.2:3001'))));
  });
}
