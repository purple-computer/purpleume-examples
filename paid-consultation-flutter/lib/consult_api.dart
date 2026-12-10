import 'dart:convert';

import 'package:http/http.dart' as http;

/// An answer of the server that was not a success, with its message.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

/// A time the consultant offers. Prices are in cents.
class Slot {
  const Slot({required this.id, required this.start, required this.end, required this.price, required this.currency, this.booking});
  final String id;
  final DateTime start;
  final DateTime end;
  final int price;
  final String currency;

  /// For the consultant: the booking that holds or owns the slot.
  final SlotBooking? booking;

  static Slot fromJson(Map<String, dynamic> j) => Slot(
        id: j['id'] as String,
        start: DateTime.fromMillisecondsSinceEpoch(j['start'] as int),
        end: DateTime.fromMillisecondsSinceEpoch(j['end'] as int),
        price: j['price'] as int,
        currency: j['currency'] as String,
        booking: j['booking'] == null ? null : SlotBooking.fromJson(j['booking'] as Map<String, dynamic>),
      );
}

class SlotBooking {
  const SlotBooking(this.id, this.status, this.clientName);
  final String id;
  final String status;
  final String clientName;

  static SlotBooking fromJson(Map<String, dynamic> j) =>
      SlotBooking(j['id'] as String, j['status'] as String, j['clientName'] as String);
}

/// A booking as the server shows it.
class BookingView {
  const BookingView({
    required this.id,
    required this.status,
    required this.start,
    required this.end,
    required this.joinFrom,
    required this.clientName,
    required this.serverOffset,
    this.checkoutUrl,
  });
  final String id;

  /// pending (in Stripe Checkout), paid (the webhook said so) or expired.
  final String status;
  final DateTime start;
  final DateTime end;
  final DateTime joinFrom;
  final String clientName;
  final String? checkoutUrl;

  /// The server's clock minus this device's, to count down correctly.
  final Duration serverOffset;

  static BookingView fromJson(Map<String, dynamic> j, DateTime received) => BookingView(
        id: j['id'] as String,
        status: j['status'] as String,
        start: DateTime.fromMillisecondsSinceEpoch(j['start'] as int),
        end: DateTime.fromMillisecondsSinceEpoch(j['end'] as int),
        joinFrom: DateTime.fromMillisecondsSinceEpoch(j['joinFrom'] as int),
        clientName: j['clientName'] as String,
        checkoutUrl: j['checkoutUrl'] as String?,
        serverOffset: DateTime.fromMillisecondsSinceEpoch(j['now'] as int).difference(received),
      );
}

/// A booking just made: the Checkout address, and the client's session.
class NewBooking {
  const NewBooking(this.bookingId, this.checkoutUrl, this.session);
  final String bookingId;
  final String checkoutUrl;
  final String session;
}

/// The consultation server's routes. The API key secret and the Stripe key
/// stay on the server.
class ConsultApi {
  ConsultApi(this.baseUrl, {http.Client? client, DateTime Function()? clock})
      : _client = client ?? http.Client(),
        _clock = clock ?? DateTime.now;
  final String baseUrl;
  final http.Client _client;
  final DateTime Function() _clock;

  Future<Map<String, dynamic>> _send(String method, String path, {String? bearer, Map<String, dynamic>? body}) async {
    final http.Response res;
    try {
      final req = http.Request(method, Uri.parse('$baseUrl$path'))..headers['content-type'] = 'application/json';
      if (bearer != null) req.headers['authorization'] = 'Bearer $bearer';
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await _client.send(req)).timeout(const Duration(seconds: 20));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the server at $baseUrl ($e)');
    }
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      data = {};
    }
    if (res.statusCode < 200 || res.statusCode > 299) {
      throw ApiException(res.statusCode, data['error'] as String? ?? 'The server answered ${res.statusCode}');
    }
    return data;
  }

  List<Slot> _slots(Map<String, dynamic> data) => [for (final s in data['slots'] as List) Slot.fromJson(s as Map<String, dynamic>)];

  Future<List<Slot>> freeSlots() async => _slots(await _send('GET', '/api/slots'));

  /// Holds the slot and creates the Stripe Checkout Session. Send the
  /// client's session from an earlier booking, if any, to stay the same client.
  Future<NewBooking> book(String slotId, String name, {String? session}) async {
    final d = await _send('POST', '/api/bookings', bearer: session, body: {'slotId': slotId, 'name': name});
    return NewBooking(d['bookingId'] as String, d['checkoutUrl'] as String, d['session'] as String);
  }

  Future<BookingView> booking(String id, String session) async =>
      BookingView.fromJson(await _send('GET', '/api/bookings/$id', bearer: session), _clock());

  /// A token for the booking's room: only for a paid booking, during its time.
  Future<String> token(String id, String session) async =>
      (await _send('POST', '/api/bookings/$id/token', bearer: session))['token'] as String;

  // The consultant. The passcode stands in for your sign-in.
  Future<String> signIn(String passcode) async =>
      (await _send('POST', '/api/consultant/sign-in', body: {'passcode': passcode}))['session'] as String;

  Future<List<Slot>> consultantSlots(String session) async => _slots(await _send('GET', '/api/consultant/slots', bearer: session));

  Future<void> addSlot(String session, DateTime start, int minutes, int priceCents) => _send('POST', '/api/consultant/slots',
      bearer: session, body: {'start': start.toUtc().toIso8601String(), 'minutes': minutes, 'price': priceCents});
}
