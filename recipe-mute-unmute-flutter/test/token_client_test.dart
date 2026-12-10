import 'package:mute_unmute/token_client.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('reads the token and the seat', () {
    final a = readTokenAnswer(200, '{"token":"t","seat":"s"}');
    expect(a.token, 't');
    expect(a.seat, 's');
    expect(a.host, isFalse);
    expect(readTokenAnswer(200, '{"token":"t","seat":"s","host":true}').host, isTrue);
  });

  test("an error carries the server's words", () {
    expect(
      () => readTokenAnswer(401, '{"error":"wrong passcode"}'),
      throwsA(isA<TokenException>().having((e) => e.message, 'message', 'Token server: wrong passcode')),
    );
    expect(
      () => readTokenAnswer(502, '<html>'),
      throwsA(isA<TokenException>().having((e) => e.message, 'message', 'Token server: HTTP 502')),
    );
  });

  test('a 200 without a token is an error', () {
    expect(() => readTokenAnswer(200, '{"seat":"s"}'), throwsA(isA<TokenException>()));
  });
}
