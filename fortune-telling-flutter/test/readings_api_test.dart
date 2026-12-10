import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:fortune_telling/readings_api.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('starting a reading keeps the session for the next one', () async {
    final auth = <String?>[];
    final api = ReadingsApi('http://server', client: MockClient((req) async {
      auth.add(req.headers['authorization']);
      expect(jsonDecode(req.body), containsPair('minutes', 10));
      return http.Response(jsonEncode({'readingId': 'r1', 'checkoutUrl': 'https://checkout.stripe.com/x', 'session': 'c1'}), 201);
    }));
    final first = await api.start(10, 'Ana');
    await api.start(10, 'Ana', session: first.session);
    expect(auth, [null, 'Bearer c1']);
  });

  test('the reading is read with the minutes so far', () async {
    final api = ReadingsApi('http://server', client: MockClient((req) async {
      return http.Response(
          jsonEncode({
            'id': 'r1', 'status': 'authorized', 'clientName': 'Ana', 'maxMinutes': 10, 'pricePerMinute': 150, 'currency': 'usd',
            'togetherSeconds': 95, 'minutesSoFar': 2, 'ended': false, 'endReason': null, 'billedMinutes': null, 'amount': null,
            'inRoom': ['reader', 'client'], 'checkoutUrl': null, 'now': 1,
          }),
          200);
    }));
    final r = await api.reading('r1', 'c1');
    expect(r.minutesSoFar, 2);
    expect(r.togetherSeconds, 95);
  });

  test('no token before the hold says why', () async {
    final api = ReadingsApi('http://server', client: MockClient((req) async => http.Response('{"error":"not_authorized"}', 403)));
    await expectLater(api.token('r1', 'c1'), throwsA(isA<ApiException>().having((e) => e.message, 'm', 'not_authorized')));
  });
}
