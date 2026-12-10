import 'dart:convert';

import 'package:audio_rooms/talks_api.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('the token request sends the session, and the invitation when there is one', () async {
    final bodies = <Map<String, dynamic>>[];
    final api = TalksApi('http://server', client: MockClient((req) async {
      expect(req.headers['authorization'], 'Bearer s1');
      bodies.add(jsonDecode(req.body) as Map<String, dynamic>);
      return http.Response(jsonEncode({'token': 'jwt', 'role': bodies.last.containsKey('invite') ? 'speaker' : 'listener'}), 200);
    }));
    expect((await api.token('t1', 's1')).role, 'listener');
    expect(bodies.last, isEmpty);
    expect((await api.token('t1', 's1', invite: 'inv')).role, 'speaker');
    expect(bodies.last, {'invite': 'inv'});
  });

  test('the listener state and the live talks are read', () async {
    final api = TalksApi('http://server', client: MockClient((req) async {
      if (req.url.path == '/api/talks') {
        return http.Response(
            jsonEncode({
              'talks': [
                {'id': 't1', 'topic': 'Jazz', 'speakers': ['Host'], 'listeners': 3},
              ],
            }),
            200);
      }
      return http.Response(jsonEncode({'invite': 'inv', 'audience': false, 'hand': true}), 200);
    }));
    final talks = await api.liveTalks();
    expect(talks.single.listeners, 3);
    final me = await api.me('t1', 's1');
    expect(me.invite, 'inv');
    expect(me.hand, isTrue);
  });

  test('the host action carries the identity and the flags', () async {
    late Map<String, dynamic> sent;
    final api = TalksApi('http://server', client: MockClient((req) async {
      expect(req.url.path, '/api/talks/t1/remove');
      sent = jsonDecode(req.body) as Map<String, dynamic>;
      return http.Response('{"ok":true}', 200);
    }));
    await api.act('t1', 'host', 'remove', 'l-1', ban: true);
    expect(sent, {'identity': 'l-1', 'ban': true});
  });

  test('an error comes back with its message', () async {
    final api = TalksApi('http://server', client: MockClient((req) async => http.Response('{"error":"wrong passcode"}', 403)));
    await expectLater(api.hostSignIn('x'), throwsA(isA<ApiException>().having((e) => e.message, 'm', 'wrong passcode')));
  });
}
