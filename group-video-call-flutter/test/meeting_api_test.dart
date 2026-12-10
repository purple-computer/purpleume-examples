import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:group_video_call/meeting_api.dart';
import 'package:group_video_call/messages.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:purpleume/purpleume.dart';

void main() {
  test('join sends the name and keeps the session; the token request sends the session as Bearer', () async {
    final seen = <http.Request>[];
    final api = MeetingApi('http://server', client: MockClient((req) async {
      seen.add(req);
      if (req.url.path.endsWith('/join')) {
        return http.Response(jsonEncode({'session': 'sealed', 'identity': 'u-1'}), 200);
      }
      return http.Response(jsonEncode({'token': 'jwt'}), 200);
    }));

    final me = await api.join('  ABCDEFGHJK-0123456789ab ', ' Ada ');
    expect(me.meetingId, 'abcdefghjk-0123456789ab');
    expect(me.identity, 'u-1');
    expect(seen.single.url.toString(), 'http://server/api/meetings/abcdefghjk-0123456789ab/join');
    expect(jsonDecode(seen.single.body), {'name': ' Ada '});
    expect(seen.single.headers['authorization'], isNull);

    expect(await api.token(me), 'jwt');
    expect(seen.last.headers['authorization'], 'Bearer sealed');
  });

  test('an error of the server comes back with its message', () async {
    final api = MeetingApi('http://server', client: MockClient((req) async {
      return http.Response(jsonEncode({'error': 'wrong passcode'}), 403);
    }));
    await expectLater(
      api.createMeeting('nope'),
      throwsA(isA<ApiException>().having((e) => e.status, 'status', 403).having((e) => e.message, 'message', 'wrong passcode')),
    );
  });

  test('a server that cannot be reached, or that answers without JSON, gives a sentence', () async {
    final down = MeetingApi('http://server', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(down.createMeeting('x'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)));
    final html = MeetingApi('http://server', client: MockClient((req) async => http.Response('<html>', 502)));
    await expectLater(html.createMeeting('x'), throwsA(isA<ApiException>().having((e) => e.message, 'm', contains('502'))));
  });

  test('errors and endings in words', () {
    expect(describeError(const PurpleumeException(PurpleumeErrorCode.limitExceeded, 'x')), contains('full'));
    expect(describeLeft(DisconnectReason.roomClosed, null), 'The meeting was closed.');
    expect(
      describeLeft(DisconnectReason.serverRestart, const PurpleumeException(PurpleumeErrorCode.unknown, 'x', reason: 'spending_limit')),
      contains('spending limit'),
    );
  });
}
