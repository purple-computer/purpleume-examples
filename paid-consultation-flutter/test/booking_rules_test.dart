import 'package:flutter_test/flutter_test.dart';
import 'package:paid_consultation/booking_rules.dart';

void main() {
  final start = DateTime.utc(2030, 1, 1, 10);
  final joinFrom = start.subtract(const Duration(minutes: 5));
  final end = start.add(const Duration(minutes: 30));
  JoinState at(String status, DateTime now) => joinState(status: status, now: now, joinFrom: joinFrom, end: end);

  test('Join opens only for a paid booking, from five minutes before the start until the end', () {
    expect(at('pending', start), JoinState.waitingForPayment);
    expect(at('expired', start), JoinState.expired);
    expect(at('paid', joinFrom.subtract(const Duration(seconds: 1))), JoinState.tooEarly);
    expect(at('paid', joinFrom), JoinState.open);
    expect(at('paid', end.subtract(const Duration(seconds: 1))), JoinState.open);
    expect(at('paid', end), JoinState.ended);
  });

  test('countdowns and prices in words', () {
    expect(countdown(const Duration(seconds: 42)), '0:42');
    expect(countdown(const Duration(minutes: 12, seconds: 3)), '12:03');
    expect(countdown(const Duration(hours: 1, minutes: 5, seconds: 9)), '1:05:09');
    expect(countdown(const Duration(seconds: -5)), '0:00');
    expect(price(3000, 'usd'), '30.00 USD');
    expect(price(1505, 'eur'), '15.05 EUR');
  });
}
