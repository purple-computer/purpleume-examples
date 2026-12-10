import 'dart:convert';

import 'package:fan_meeting/api.dart';
import 'package:fan_meeting/models.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  group('ServerClock', () {
    test('counts down on the server clock even when the phone is off by minutes', () {
      final clock = ServerClock();
      final phone = DateTime.fromMillisecondsSinceEpoch(1_000_000);
      // The server says it is 3 minutes later than the phone thinks.
      clock.sync(1_000_000 + 180_000, localNow: phone);
      final endsAt = 1_000_000 + 180_000 + 20_000;
      expect(clock.remaining(endsAt, localNow: phone), const Duration(seconds: 20));
      expect(clock.remaining(endsAt, localNow: phone.add(const Duration(seconds: 25))), Duration.zero);
    });
  });

  test('formatCountdown rounds up to whole seconds', () {
    expect(formatCountdown(const Duration(seconds: 65)), '1:05');
    expect(formatCountdown(const Duration(milliseconds: 400)), '0:01');
    expect(formatCountdown(Duration.zero), '0:00');
  });

  test('the fan screen for each ticket status', () {
    expect(stageOf('queued'), FanStage.waiting);
    expect(stageOf('called'), FanStage.called);
    expect(stageOf('live'), FanStage.live);
    expect(stageOf('used'), FanStage.done);
    expect(stageOf('unused'), FanStage.missed);
  });

  test("a fan's identity is the one the server puts in the token", () {
    expect(const Fan(id: 'ab12cd34', name: 'Mia', status: 'live', endsAt: 0).identity, 'fan-ab12cd34');
  });

  group('MeetApi', () {
    test('after redeeming, the ticket code is the Bearer token', () async {
      final auth = <String?>[];
      final api = MeetApi('http://server', client: MockClient((req) async {
        auth.add(req.headers['authorization']);
        if (req.url.path == '/api/redeem') return http.Response(jsonEncode({'status': 'queued', 'name': 'Mia', 'turnSeconds': 20}), 200);
        return http.Response(jsonEncode({'status': 'queued', 'name': 'Mia', 'position': 2, 'turnSeconds': 20, 'endsAt': 0, 'now': 5}), 200);
      }));
      await api.redeem('3f0c1a2e-0000-4000-8000-000000000000', 'Mia');
      final turn = await api.turn();
      expect(turn.position, 2);
      expect(turn.stage, FanStage.waiting);
      expect(auth, [null, 'Bearer 3f0c1a2e-0000-4000-8000-000000000000']);
    });

    test('a wrong ticket keeps no code, and the error is the server\'s', () async {
      final api = MeetApi('http://server', client: MockClient((req) async => http.Response(jsonEncode({'error': 'This ticket is not valid.'}), 404)));
      await expectLater(api.redeem('nope', 'Mia'), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'This ticket is not valid.')));
      expect(api.bearer, isNull);
    });

    test('the staff session, the state and the controls', () async {
      final bodies = <Object?>[];
      final api = MeetApi('http://server', client: MockClient((req) async {
        bodies.add(req.body.isEmpty ? null : jsonDecode(req.body));
        return switch (req.url.path) {
          '/api/host' => http.Response(jsonEncode({'session': '99.sig'}), 200),
          '/api/host/state' => http.Response(
              jsonEncode({
                'current': {'id': 'ab12cd34', 'name': 'Mia', 'status': 'live', 'endsAt': 9000},
                'queued': [
                  {'id': 'ef56', 'name': 'Bo', 'status': 'queued', 'endsAt': 0},
                ],
                'paused': false,
                'now': 1000,
              }),
              200),
          _ => http.Response(jsonEncode({'ok': true}), 200),
        };
      }));
      await api.signIn('backstage pass 2026');
      expect(api.bearer, '99.sig');
      final s = await api.state();
      expect(s.current!.identity, 'fan-ab12cd34');
      expect(s.queued.single.name, 'Bo');
      await api.control('end');
      expect(bodies.last, {'action': 'end'});
    });
  });
}
