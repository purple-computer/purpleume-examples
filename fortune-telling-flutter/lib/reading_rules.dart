// What the reading screens say, kept apart from the widgets so that it can
// be tested. The server counts the minutes and decides the charge.
import 'readings_api.dart';

/// "1.50 USD": an amount in the smallest unit of the currency. Yen and the
/// other currencies without cents are shown whole.
String money(int amount, String currency) {
  const whole = {'jpy', 'krw', 'vnd', 'clp', 'isk', 'huf', 'twd', 'ugx'};
  final c = currency.toLowerCase();
  if (whole.contains(c)) return '$amount ${c.toUpperCase()}';
  return '${amount ~/ 100}.${(amount % 100).toString().padLeft(2, '0')} ${c.toUpperCase()}';
}

/// Whether Join is offered: Stripe holds the payment and the reading has not ended.
bool canJoin(Reading r) => r.status == 'authorized' && !r.ended;

/// The reading's state, in a sentence.
String describe(Reading r) {
  if (r.status == 'pending') return 'Waiting for Stripe to confirm the hold on the card.';
  if (r.status == 'expired') return 'The payment was not completed. Nothing was charged.';
  if (r.status == 'charged') return 'Charged ${r.billedMinutes} min: ${money(r.amount ?? 0, r.currency)}. The rest of the hold was released.';
  if (r.status == 'released') return 'Nothing to charge. The hold on the card was released.';
  if (r.ended) return 'The reading has ended. Charging the minutes used...';
  return '${r.minutesSoFar} of ${r.maxMinutes} min so far (${money(r.minutesSoFar * r.pricePerMinute, r.currency)}).';
}
