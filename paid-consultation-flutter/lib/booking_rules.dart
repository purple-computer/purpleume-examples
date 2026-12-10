// What the booking screen shows and allows, kept apart from the widgets so
// that it can be tested. The server decides again for every token.

enum JoinState { waitingForPayment, expired, tooEarly, open, ended }

/// Where a booking stands at `now` (on the server's clock).
JoinState joinState({required String status, required DateTime now, required DateTime joinFrom, required DateTime end}) {
  if (status == 'expired') return JoinState.expired;
  if (status != 'paid') return JoinState.waitingForPayment;
  if (!now.isBefore(end)) return JoinState.ended;
  if (now.isBefore(joinFrom)) return JoinState.tooEarly;
  return JoinState.open;
}

/// "1:05:09", "12:03", "0:42": a countdown.
String countdown(Duration d) {
  if (d.isNegative) d = Duration.zero;
  final s = d.inSeconds;
  String two(int n) => n.toString().padLeft(2, '0');
  return s >= 3600 ? '${s ~/ 3600}:${two(s % 3600 ~/ 60)}:${two(s % 60)}' : '${s ~/ 60}:${two(s % 60)}';
}

/// "30.00 USD": a price in cents.
String price(int cents, String currency) => '${(cents ~/ 100)}.${(cents % 100).toString().padLeft(2, '0')} ${currency.toUpperCase()}';

/// "Fri 14:30": when a slot starts, in this device's time zone.
String when(DateTime t) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  final l = t.toLocal();
  return '${days[l.weekday - 1]} ${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
}
