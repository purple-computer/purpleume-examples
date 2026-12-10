import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:random_voice_chat/api.dart';
import 'package:random_voice_chat/models.dart';

class MemoryDevices implements DeviceStore {
  String? device;
  @override
  Future<String?> read() async => device;
  @override
  Future<void> write(String d) async => device = d;
}

void main() {
  test('colours from the server, grey for anything else', () {
    expect(colourValue('#d9480f'), 0xffd9480f);
    expect(colourValue('red'), 0xff868e96);
    expect(colourValue(null), 0xff868e96);
  });

  test("the stranger's colour from the token's metadata", () {
    expect(colourOfMetadata('{"colour":"#2b8a3e"}'), '#2b8a3e');
    expect(colourOfMetadata('not json'), isNull);
    expect(colourOfMetadata(null), isNull);
  });

  test('a dropped connection is waited for; anything else searches again', () {
    expect(afterLeft('timeout'), AfterLeft.waitForReturn);
    expect(afterLeft('left'), AfterLeft.searchAgain);
    expect(afterLeft('banned'), AfterLeft.searchAgain);
    expect(afterLeft(null), AfterLeft.searchAgain);
  });

  group('VoiceApi', () {
    test('keeps the device id from the first answer and sends it from then on', () async {
      final auth = <String?>[];
      final devices = MemoryDevices();
      var n = 0;
      final api = VoiceApi('http://server', devices, client: MockClient((req) async {
        auth.add(req.headers['authorization']);
        n++;
        if (n == 1) return http.Response(jsonEncode({'status': 'waiting', 'device': 'd-11111111-1111-4111-8111-111111111111'}), 200);
        return http.Response(jsonEncode({'status': 'matched', 'token': 'jwt', 'nickname': 'Calm Otter', 'colour': '#1971c2'}), 200);
      }));
      expect((await api.match()).matched, isFalse);
      final m = await api.match();
      expect(m.matched, isTrue);
      expect(m.nickname, 'Calm Otter');
      expect(auth, [null, 'Bearer d-11111111-1111-4111-8111-111111111111']);
    });

    test('a ban is an answer, not an error', () async {
      final api = VoiceApi('http://server', MemoryDevices(), client: MockClient((req) async => http.Response(jsonEncode({'status': 'banned'}), 403)));
      expect((await api.match()).status, 'banned');
    });

    test('errors in the server\'s words, and a server that cannot be reached', () async {
      final api = VoiceApi('http://server', MemoryDevices(), client: MockClient((req) async => http.Response(jsonEncode({'error': 'no match'}), 404)));
      await expectLater(api.token(), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'no match')));
      await expectLater(api.report(), throwsA(isA<ApiException>().having((e) => e.status, 'status', 404)));
      final down = VoiceApi('http://server', MemoryDevices(), client: MockClient((req) async => throw http.ClientException('refused')));
      await expectLater(down.match(), throwsA(isA<ApiException>().having((e) => e.status, 'status', 0)));
    });
  });
}
