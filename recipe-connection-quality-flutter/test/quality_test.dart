import 'package:connection_quality/quality.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:purpleume/purpleume.dart';

void main() {
  test('bars: three for excellent down to none for lost', () {
    expect(ConnectionQuality.values.map(barsFor), [3, 2, 1, 0]);
  });

  test('weak bars say whose link it is', () {
    expect(describe(ConnectionQuality.poor, isYou: false), contains('not yours'));
    expect(describe(ConnectionQuality.poor, isYou: true), contains('Wi-Fi'));
    expect(describe(ConnectionQuality.good, isYou: true), 'Your connection is fine');
    expect(describe(ConnectionQuality.lost, isYou: false), contains('from them'));
  });

  group('PoorWatch', () {
    final t0 = DateTime.utc(2026, 12, 10, 12);

    test('suggests after 20 seconds of poor, once per spell', () {
      final w = PoorWatch();
      expect(w.update(ConnectionQuality.poor, t0), isFalse);
      expect(w.check(t0.add(const Duration(seconds: 19))), isFalse);
      expect(w.check(t0.add(const Duration(seconds: 20))), isTrue);
      expect(w.check(t0.add(const Duration(seconds: 30))), isFalse);
      // lost continues the same spell
      expect(w.update(ConnectionQuality.lost, t0.add(const Duration(seconds: 31))), isFalse);
    });

    test('a good reading ends the spell and starts the count again', () {
      final w = PoorWatch();
      w.update(ConnectionQuality.poor, t0);
      w.update(ConnectionQuality.good, t0.add(const Duration(seconds: 15)));
      w.update(ConnectionQuality.poor, t0.add(const Duration(seconds: 16)));
      expect(w.check(t0.add(const Duration(seconds: 25))), isFalse);
      expect(w.check(t0.add(const Duration(seconds: 36))), isTrue);
    });

    test('never fires while good', () {
      final w = PoorWatch(after: Duration.zero);
      expect(w.update(ConnectionQuality.excellent, t0), isFalse);
      expect(w.check(t0.add(const Duration(minutes: 5))), isFalse);
    });
  });

  group('QualityBoard', () {
    test('one notifier per identity, updated in place', () {
      final b = QualityBoard();
      final n = b.of('ada');
      expect(n.value, ConnectionQuality.good);
      var calls = 0;
      n.addListener(() => calls++);
      b.set('ada', ConnectionQuality.poor);
      b.set('bob', ConnectionQuality.excellent);
      expect(identical(b.of('ada'), n), isTrue);
      expect(n.value, ConnectionQuality.poor);
      expect(calls, 1);
      b.dispose();
    });

    test('retain drops the ones who left', () {
      final b = QualityBoard();
      b.set('ada', ConnectionQuality.poor);
      b.set('bob', ConnectionQuality.poor);
      b.retain(['ada']);
      expect(b.of('bob').value, ConnectionQuality.good); // a new one
      expect(b.of('ada').value, ConnectionQuality.poor);
      b.dispose();
    });
  });
}
