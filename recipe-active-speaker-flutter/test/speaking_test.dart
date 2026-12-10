import 'package:active_speaker/speaking.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the WebSocket address follows the token server', () {
    expect(speakingUrl('http://10.0.2.2:3001', 'tutor-1').toString(), 'ws://10.0.2.2:3001/ws?room=tutor-1');
    expect(speakingUrl('https://speaker.example.com', 'a b').toString(), 'wss://speaker.example.com/ws?room=a+b');
  });

  test('reads the speakers', () {
    expect(parseSpeaking('{"speaking":["user-1","user-2"]}'), {'user-1', 'user-2'});
    expect(parseSpeaking('{"speaking":[]}'), <String>{});
  });

  test('anything else is ignored', () {
    expect(parseSpeaking('not json'), isNull);
    expect(parseSpeaking('{"speaking":"user-1"}'), isNull);
    expect(parseSpeaking([1, 2]), isNull);
  });

  test('retries slow down to 10 seconds', () {
    expect([0, 1, 2, 3, 4, 5, 9].map((a) => retryDelay(a).inSeconds), [1, 2, 4, 8, 10, 10, 10]);
  });
}
