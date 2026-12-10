import 'dart:convert';

import 'package:fitness_class/class_api.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('join keeps the session and sends it back for the token', () async {
    final seen = <String, String?>{};
    final api = ClassApi('http://server', client: MockClient((req) async {
      seen[req.url.path] = req.headers['authorization'];
      if (req.url.path == '/api/join') {
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        expect(body, {'class': 'yoga', 'name': 'Ann', 'passcode': 'member passcode!!'});
        return http.Response(jsonEncode({'session': 'abc.def', 'identity': 'member-1', 'role': 'member'}), 200);
      }
      return http.Response(jsonEncode({'token': 'tok'}), 200);
    }));
    await api.join(className: 'yoga', name: 'Ann', passcode: 'member passcode!!');
    expect(api.role, Role.member);
    expect(api.identity, 'member-1');
    expect(await api.token(), 'tok');
    expect(seen['/api/join'], isNull);
    expect(seen['/api/token'], 'Bearer abc.def');
  });

  test('the instructor role comes from the server', () async {
    final api = ClassApi('http://server', client: MockClient((req) async {
      return http.Response(jsonEncode({'session': 's.m', 'identity': 'instructor', 'role': 'instructor'}), 200);
    }));
    await api.join(className: 'yoga', name: 'Kim', passcode: 'instructor passcode');
    expect(api.role, Role.instructor);
  });

  test('class control posts the member it is about', () async {
    final calls = <String>[];
    final api = ClassApi('http://server', client: MockClient((req) async {
      calls.add('${req.url.path} ${req.body}');
      if (req.url.path == '/api/class/mute-members') return http.Response('{"muted":3}', 200);
      return http.Response('{}', 200);
    }));
    expect(await api.muteMembers(), 3);
    await api.unmute('member-0123456789abcdef');
    await api.remove('member-0123456789abcdef');
    await api.endClass();
    expect(calls, [
      '/api/class/mute-members {}',
      '/api/class/unmute {"identity":"member-0123456789abcdef"}',
      '/api/class/remove {"identity":"member-0123456789abcdef"}',
      '/api/class/end {}',
    ]);
  });

  test("the server's error becomes the message", () async {
    final api = ClassApi('http://server', client: MockClient((req) async {
      return http.Response('{"error":"wrong passcode"}', 403);
    }));
    await expectLater(
      api.join(className: 'yoga', name: 'Ann', passcode: 'nope'),
      throwsA(isA<ClassApiException>().having((e) => e.message, 'message', 'wrong passcode').having((e) => e.status, 'status', 403)),
    );
  });

  test('a server that cannot be reached says where it looked', () async {
    final api = ClassApi('http://10.0.2.2:3001', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(api.token(), throwsA(isA<ClassApiException>().having((e) => e.message, 'message', contains('10.0.2.2:3001'))));
  });

  test('an answer that is not JSON still gives a message', () async {
    final api = ClassApi('http://server', client: MockClient((req) async => http.Response('<html>', 502)));
    await expectLater(api.token(), throwsA(isA<ClassApiException>().having((e) => e.message, 'message', contains('502'))));
  });
}
