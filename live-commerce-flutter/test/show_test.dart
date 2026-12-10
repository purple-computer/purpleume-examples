import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:live_commerce/api.dart';
import 'package:live_commerce/models.dart';
import 'package:live_commerce/show_controller.dart';

Map<String, dynamic> card(String id, {int stock = 8, int sold = 0}) =>
    {'id': id, 'name': id, 'price': 4500, 'currency': 'usd', 'stock': stock, 'sold': sold};
Map<String, dynamic> comment(int id, [String text = 'hi']) => {'id': id, 'from': 'Vic', 'identity': 'viewer-v1', 'text': text};
Map<String, dynamic> feed({Map<String, dynamic>? card, List<Map<String, dynamic>> comments = const [], bool ended = false}) =>
    {'card': card, 'pinned': null, 'comments': comments, 'shown': [?card], 'ended': ended};

void main() {
  group('formatPrice', () {
    test('cents for most currencies, whole units for yen', () {
      expect(formatPrice(2400, 'usd'), r'$24.00');
      expect(formatPrice(6805, 'EUR'), '€68.05');
      expect(formatPrice(2400, 'jpy'), '¥2400');
      expect(formatPrice(150, 'chf'), 'CHF 1.50');
    });
  });

  test('the stock line and sold out', () {
    expect(ProductCard.fromJson(card('tray', stock: 3, sold: 5)).stockLine, '3 left · 5 sold');
    expect(ProductCard.fromJson(card('tray', stock: 0, sold: 8)).soldOut, isTrue);
  });

  test('the host is the identity the server made from the passcode', () {
    expect(isHostIdentity('host-0123456789ab'), isTrue);
    expect(isHostIdentity('viewer-host-1'), isFalse);
  });

  group('ShowApi', () {
    test('join keeps the session and sends it as a Bearer token', () async {
      final seen = <String?>[];
      final api = ShowApi('http://server', client: MockClient((req) async {
        seen.add(req.headers['authorization']);
        if (req.url.path == '/api/join') {
          expect(jsonDecode(req.body), {'name': 'Hana', 'passcode': 'studio door 42 open'});
          return http.Response(jsonEncode({'session': 's.1', 'role': 'host', 'identity': 'host-1', 'name': 'Hana', 'products': []}), 200);
        }
        return http.Response(jsonEncode({'token': 'jwt'}), 200);
      }));
      final s = await api.join('Hana', passcode: 'studio door 42 open');
      expect(s.isHost, isTrue);
      expect(await api.token(), 'jwt');
      expect(seen, [null, 'Bearer s.1']);
    });

    test("the server's error message, and a server that cannot be reached", () async {
      final api = ShowApi('http://server', client: MockClient((req) async => http.Response(jsonEncode({'error': 'wrong host passcode'}), 403)));
      await expectLater(api.join('Eve', passcode: 'x'), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'wrong host passcode')));
      final down = ShowApi('http://server', client: MockClient((req) async => throw http.ClientException('refused')));
      await expectLater(down.token(), throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)));
    });
  });

  group('ShowController', () {
    test('asks for the comments after the last one the feed returned', () async {
      final afters = <String?>[];
      final answers = [
        feed(card: card('mug'), comments: [comment(1), comment(2)]),
        feed(card: card('tray'), comments: [comment(4)]),
      ];
      final api = ShowApi('http://server', client: MockClient((req) async {
        if (req.url.path == '/api/comment') return http.Response(jsonEncode({'comment': comment(5, 'mine')}), 200);
        afters.add(req.url.queryParameters['after']);
        return http.Response(jsonEncode(answers.removeAt(0)), 200);
      }));
      final show = ShowController(api);
      await show.poll();
      expect(show.card!.id, 'mug');
      // Your own comment shows at once, but the next poll still asks after 2,
      // so comment 4 from someone else is not skipped.
      await show.comment('mine');
      await show.poll();
      expect(afters, ['0', '2']);
      expect(show.comments.map((c) => c.id), [1, 2, 4, 5]);
      expect(show.card!.id, 'tray');
    });

    test('the end of the show, and an error that stays until the next answer', () async {
      var fail = true;
      final api = ShowApi('http://server', client: MockClient((req) async {
        if (fail) return http.Response(jsonEncode({'error': 'join first'}), 401);
        return http.Response(jsonEncode(feed(card: card('mug'), ended: true)), 200);
      }));
      final show = ShowController(api);
      await show.poll();
      expect(show.error, 'join first');
      fail = false;
      await show.poll();
      expect(show.error, isNull);
      expect(show.ended, isTrue);
      expect(show.shown.single.id, 'mug');
    });

    test('keeps the newest 50 comments', () {
      final show = ShowController(ShowApi('http://server'));
      show.apply(Feed.fromJson(feed(comments: [for (var i = 1; i <= 60; i++) comment(i)])));
      expect(show.comments.length, 50);
      expect(show.comments.first.id, 11);
    });
  });
}
