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

/// What the start screen shows.
class ShopStatus {
  const ShopStatus(this.readerAvailable, this.pricePerMinute, this.currency, this.choices);
  final bool readerAvailable;
  final int pricePerMinute;
  final String currency;
  final List<int> choices;
}

/// A reading as the server shows it. Amounts are in the smallest unit of
/// the currency.
class Reading {
  const Reading({
    required this.id,
    required this.status,
    required this.clientName,
    required this.maxMinutes,
    required this.pricePerMinute,
    required this.currency,
    required this.togetherSeconds,
    required this.minutesSoFar,
    required this.ended,
    this.billedMinutes,
    this.amount,
    this.checkoutUrl,
  });
  final String id;

  /// pending, authorized (Stripe holds the amount), settling, charged,
  /// released or expired.
  final String status;
  final String clientName;
  final int maxMinutes;
  final int pricePerMinute;
  final String currency;

  /// Seconds the two were in the room together, from purpleUMe's webhooks.
  final int togetherSeconds;
  final int minutesSoFar;
  final bool ended;
  final int? billedMinutes;
  final int? amount;
  final String? checkoutUrl;

  static Reading fromJson(Map<String, dynamic> j) => Reading(
        id: j['id'] as String,
        status: j['status'] as String,
        clientName: j['clientName'] as String,
        maxMinutes: j['maxMinutes'] as int,
        pricePerMinute: j['pricePerMinute'] as int,
        currency: j['currency'] as String,
        togetherSeconds: j['togetherSeconds'] as int,
        minutesSoFar: j['minutesSoFar'] as int,
        ended: j['ended'] as bool,
        billedMinutes: j['billedMinutes'] as int?,
        amount: j['amount'] as int?,
        checkoutUrl: j['checkoutUrl'] as String?,
      );
}

/// A reading in the reader's list.
class ReaderItem {
  const ReaderItem(this.id, this.status, this.clientName, this.maxMinutes, this.ended);
  final String id;
  final String status;
  final String clientName;
  final int maxMinutes;
  final bool ended;
}

/// A reading just started: the Checkout address and the client's session.
class NewReading {
  const NewReading(this.readingId, this.checkoutUrl, this.session);
  final String readingId;
  final String checkoutUrl;
  final String session;
}

/// The readings server's routes. The API key secret and the Stripe key stay
/// on the server.
class ReadingsApi {
  ReadingsApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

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

  Future<ShopStatus> status() async {
    final d = await _send('GET', '/api/status');
    return ShopStatus(d['readerAvailable'] as bool, d['pricePerMinute'] as int, d['currency'] as String,
        [for (final c in d['choices'] as List) c as int]);
  }

  /// Starts a reading: the server creates a Checkout Session that holds the
  /// longest reading's price on the card. Send the session of an earlier
  /// reading, if any, to stay the same client.
  Future<NewReading> start(int minutes, String name, {String? session}) async {
    final d = await _send('POST', '/api/readings', bearer: session, body: {'minutes': minutes, 'name': name});
    return NewReading(d['readingId'] as String, d['checkoutUrl'] as String, d['session'] as String);
  }

  Future<Reading> reading(String id, String session) async => Reading.fromJson(await _send('GET', '/api/readings/$id', bearer: session));

  /// A token for the reading's room: only once Stripe holds the payment, and
  /// never after the reading ended.
  Future<String> token(String id, String session) async =>
      (await _send('POST', '/api/readings/$id/token', bearer: session))['token'] as String;

  /// Either side ends the reading; the server closes the room and charges.
  Future<void> end(String id, String session) => _send('POST', '/api/readings/$id/end', bearer: session);

  // The reader. The passcode stands in for your sign-in.
  Future<String> readerSignIn(String passcode) async =>
      (await _send('POST', '/api/reader/sign-in', body: {'passcode': passcode}))['session'] as String;

  Future<void> setAvailable(String session, bool available) =>
      _send('POST', '/api/reader/availability', bearer: session, body: {'available': available});

  Future<List<ReaderItem>> readerReadings(String session) async => [
        for (final r in (await _send('GET', '/api/reader/readings', bearer: session))['readings'] as List)
          ReaderItem(r['id'] as String, r['status'] as String, r['clientName'] as String, r['maxMinutes'] as int, r['ended'] as bool),
      ];
}
