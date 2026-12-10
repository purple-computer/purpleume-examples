import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:paid_consultation/consult_api.dart';

void main() {
  test('booking keeps the session of the first booking for the next one', () async {
    final auth = <String?>[];
    final api = ConsultApi('http://server', client: MockClient((req) async {
      auth.add(req.headers['authorization']);
      return http.Response(jsonEncode({'bookingId': 'b1', 'checkoutUrl': 'https://checkout.stripe.com/x', 'session': 'c1'}), 201);
    }));
    final first = await api.book('s1', 'Ada');
    expect(first.checkoutUrl, startsWith('https://checkout.stripe.com/'));
    await api.book('s2', 'Ada', session: first.session);
    expect(auth, [null, 'Bearer c1']);
  });

  test('the booking view carries the server clock offset', () async {
    final received = DateTime.fromMillisecondsSinceEpoch(1000000);
    final api = ConsultApi('http://server', clock: () => received, client: MockClient((req) async {
      return http.Response(
          jsonEncode({'id': 'b1', 'status': 'paid', 'start': 2000000, 'end': 3800000, 'joinFrom': 1700000, 'clientName': 'Ada', 'checkoutUrl': null, 'now': 1005000}),
          200);
    }));
    final v = await api.booking('b1', 'c1');
    expect(v.status, 'paid');
    expect(v.serverOffset, const Duration(seconds: 5));
    expect(v.checkoutUrl, isNull);
  });

  test('no token before the time says why', () async {
    final api = ConsultApi('http://server', client: MockClient((req) async => http.Response('{"error":"too_early"}', 403)));
    await expectLater(api.token('b1', 'c1'), throwsA(isA<ApiException>().having((e) => e.message, 'm', 'too_early')));
  });
}
