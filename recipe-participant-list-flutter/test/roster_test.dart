import 'package:flutter_test/flutter_test.dart';
import 'package:participant_list/roster.dart';
import 'package:purpleume/purpleume.dart';

const you = Member(identity: 'me', name: 'Me', isYou: true, mic: DeviceState.on, camera: DeviceState.on);
const ada = Member(identity: 'ada', name: 'Ada');
const bob = Member(identity: 'bob', name: 'Bob');

void main() {
  test('you first, then everyone in the order they came', () {
    final r = Roster();
    r.sync([ada, you]);
    r.sync([bob, ada, you]);
    expect(r.identities, ['me', 'ada', 'bob']);
  });

  test('order does not change when someone in the middle leaves and comes back later', () {
    final r = Roster();
    r.sync([you, ada, bob]);
    r.sync([you, bob]);
    r.sync([you, bob, ada]);
    expect(r.identities, ['me', 'bob', 'ada']);
  });

  test('the list notifies on join and leave only', () {
    final r = Roster();
    var calls = 0;
    r.addListener(() => calls++);
    r.sync([you, ada]);
    expect(calls, 1);
    r.sync([you, const Member(identity: 'ada', name: 'Ada', mic: DeviceState.muted)]);
    expect(calls, 1);
    r.sync([you]);
    expect(calls, 2);
  });

  test('a row notifies only when it changes', () {
    final r = Roster();
    r.sync([you, ada]);
    var adaCalls = 0, youCalls = 0;
    r.row('ada').addListener(() => adaCalls++);
    r.row('me').addListener(() => youCalls++);
    r.sync([you, const Member(identity: 'ada', name: 'Ada', quality: ConnectionQuality.poor)]);
    r.sync([you, const Member(identity: 'ada', name: 'Ada', quality: ConnectionQuality.poor)]);
    expect(adaCalls, 1);
    expect(youCalls, 0);
    expect(r.row('ada').value.quality, ConnectionQuality.poor);
  });

  test('sync returns who is gone, for the catch-up after a reconnect', () {
    final r = Roster();
    r.sync([you, ada, bob]);
    final gone = r.sync([you, bob]);
    expect(gone.map((m) => m.name), ['Ada']);
    expect(r.length, 2);
  });

  test('leave lines per reason, with a default for new reasons', () {
    expect(leftLine('Ada', 'left'), 'Ada left');
    expect(leftLine('Ada', 'kicked'), 'Ada was removed from the call');
    expect(leftLine('Ada', 'banned'), contains('banned'));
    expect(leftLine('Ada', 'timeout'), 'Ada lost their connection');
    expect(leftLine('Ada', null), 'Ada left while you were reconnecting');
    expect(leftLine('Ada', 'something_new'), 'Ada left');
  });
}
