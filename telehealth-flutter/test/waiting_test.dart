import 'package:flutter_test/flutter_test.dart';
import 'package:telehealth/waiting.dart';

void main() {
  test('the visit id is found in what the patient pasted', () {
    const id = '0123456789abcdef01234567';
    expect(visitIdIn(id), id);
    expect(visitIdIn('  Your visit: ${id.toUpperCase()} at 10:00'), id);
    expect(visitIdIn('https://clinic.example/visit/$id'), id);
    expect(visitIdIn('0123456789abcdef'), isNull);
    expect(visitIdIn(''), isNull);
  });

  test('the waiting room asks for an hour, then stops', () {
    expect(keepPolling(const Duration(minutes: 59)), isTrue);
    expect(keepPolling(const Duration(hours: 1)), isFalse);
  });

  test('how long someone has waited, in words', () {
    expect(waitedFor(const Duration(seconds: 20)), 'just now');
    expect(waitedFor(const Duration(minutes: 12, seconds: 30)), '12 min');
    expect(waitedFor(const Duration(hours: 1)), '1 h');
    expect(waitedFor(const Duration(hours: 1, minutes: 5)), '1 h 5 min');
  });
}
