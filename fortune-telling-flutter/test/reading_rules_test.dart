import 'package:flutter_test/flutter_test.dart';
import 'package:fortune_telling/reading_rules.dart';
import 'package:fortune_telling/readings_api.dart';

Reading reading({String status = 'authorized', bool ended = false, int soFar = 0, int? billed, int? amount}) => Reading(
      id: 'r1',
      status: status,
      clientName: 'Ana',
      maxMinutes: 10,
      pricePerMinute: 150,
      currency: 'usd',
      togetherSeconds: soFar * 60,
      minutesSoFar: soFar,
      ended: ended,
      billedMinutes: billed,
      amount: amount,
    );

void main() {
  test('money in the smallest unit, with or without cents', () {
    expect(money(150, 'usd'), '1.50 USD');
    expect(money(1500, 'eur'), '15.00 EUR');
    expect(money(300, 'jpy'), '300 JPY');
  });

  test('Join only while Stripe holds the payment and the reading has not ended', () {
    expect(canJoin(reading()), isTrue);
    expect(canJoin(reading(status: 'pending')), isFalse);
    expect(canJoin(reading(ended: true)), isFalse);
    expect(canJoin(reading(status: 'charged', ended: true)), isFalse);
  });

  test('the state in a sentence', () {
    expect(describe(reading(status: 'pending')), contains('Waiting for Stripe'));
    expect(describe(reading(soFar: 3)), '3 of 10 min so far (4.50 USD).');
    expect(describe(reading(ended: true)), contains('Charging'));
    expect(describe(reading(status: 'charged', ended: true, billed: 4, amount: 600)), contains('6.00 USD'));
    expect(describe(reading(status: 'released', ended: true)), contains('released'));
  });
}
