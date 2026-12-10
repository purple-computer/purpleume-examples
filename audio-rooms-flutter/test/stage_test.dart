import 'package:audio_rooms/stage.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('the role and the topic come from the metadata; anything else is a listener', () {
    expect(roleOf('{"role":"host","topic":"Jazz"}'), Role.host);
    expect(roleOf('{"role":"speaker"}'), Role.speaker);
    expect(roleOf('{"role":"admin"}'), Role.listener);
    expect(roleOf('not json'), Role.listener);
    expect(roleOf(null), Role.listener);
    expect(topicOf('{"role":"host","topic":"Jazz"}'), 'Jazz');
    expect(topicOf('{"topic":1}'), '');
  });

  test('the stage has the host first, the audience the listeners', () {
    final people = {'a': '{"role":"speaker"}', 'b': null, 'h': '{"role":"host","topic":"x"}', 'c': '{"role":"listener"}'};
    final s = splitStage(people.keys, (k) => people[k]);
    expect(s.stage, ['h', 'a']);
    expect(s.audience, ['b', 'c']);
  });

  test('a listener with an invitation is offered the stage; a speaker sent back joins again as a listener', () {
    expect(nextStep(role: Role.listener, invite: 'x', audience: false), StageStep.offerStage);
    expect(nextStep(role: Role.listener, invite: null, audience: true), StageStep.none);
    expect(nextStep(role: Role.speaker, invite: null, audience: true), StageStep.backToAudience);
    expect(nextStep(role: Role.speaker, invite: 'x', audience: false), StageStep.none);
    expect(nextStep(role: Role.host, invite: null, audience: false), StageStep.none);
  });
}
