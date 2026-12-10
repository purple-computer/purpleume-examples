import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:purpleume/purpleume.dart';
import 'package:telehealth/clinic_api.dart';
import 'package:telehealth/messages.dart';

void main() {
  const id = '0123456789abcdef01234567';

  test('check-in keeps the session, and the patient sends it for the status and the token', () async {
    final seen = <http.BaseRequest>[];
    final api = ClinicApi('http://server', client: MockClient((req) async {
      seen.add(req);
      if (req.url.path.endsWith('/check-in')) return http.Response(jsonEncode({'status': 'waiting', 'session': 's1'}), 200);
      if (req.url.path.endsWith('/status')) return http.Response(jsonEncode({'status': 'admitted'}), 200);
      return http.Response(jsonEncode({'token': 'jwt'}), 200);
    }));
    final me = await api.checkIn(id, 'Ada');
    expect(seen.last.headers['authorization'], isNull);
    expect(await api.status(me), VisitStatus.admitted);
    expect(seen.last.method, 'GET');
    expect(seen.last.headers['authorization'], 'Bearer s1');
    expect(await api.patientToken(me), 'jwt');
    expect(seen.last.url.path, '/api/visits/$id/token');

    // Checking in again for the same visit sends the earlier session.
    await api.checkIn(id, 'Ada', before: me);
    expect(seen.last.headers['authorization'], 'Bearer s1');
    await api.checkIn('ffffffffffffffffffffffff', 'Ada', before: me);
    expect(seen.last.headers['authorization'], isNull);
  });

  test('before Admit the token route says so', () async {
    final api = ClinicApi('http://server', client: MockClient((req) async {
      return http.Response(jsonEncode({'error': 'please wait: the clinician has not admitted you yet'}), 403);
    }));
    await expectLater(
      api.patientToken(const PatientSession(id, 's1')),
      throwsA(isA<ApiException>().having((e) => e.status, 'status', 403).having((e) => e.message, 'message', contains('wait'))),
    );
  });

  test('the clinic list reads the waiting patient and since when', () async {
    final api = ClinicApi('http://server', client: MockClient((req) async {
      expect(req.headers['authorization'], 'Bearer doc');
      return http.Response(
          jsonEncode({
            'visits': [
              {'id': id, 'status': 'waiting', 'name': 'Ada', 'waitingSince': 1700000000000, 'createdAt': 1},
              {'id': 'ffffffffffffffffffffffff', 'status': 'something new'},
            ],
          }),
          200);
    }));
    final visits = await api.visits('doc');
    expect(visits.first.status, VisitStatus.waiting);
    expect(visits.first.waitingSince, DateTime.fromMillisecondsSinceEpoch(1700000000000));
    expect(visits.last.status, VisitStatus.open);
  });

  test('a server that cannot be reached gives a sentence', () async {
    final api = ClinicApi('http://server', client: MockClient((req) async => throw http.ClientException('refused')));
    await expectLater(api.signIn('x'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)));
  });

  test('endings in words', () {
    expect(describeLeft(DisconnectReason.roomClosed, null), 'The visit has ended.');
    expect(describeError(const PurpleumeException(PurpleumeErrorCode.devicePermissionDenied, 'x')), contains('Allow'));
  });
}
