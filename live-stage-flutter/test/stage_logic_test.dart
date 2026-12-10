import 'package:flutter_test/flutter_test.dart';
import 'package:live_stage/stage_api.dart';
import 'package:live_stage/stage_logic.dart';

void main() {
  test('join again only when the server moved the viewer between audience and stage', () {
    expect(mustRejoin(Mode.watching, ViewerState.audience), isFalse);
    expect(mustRejoin(Mode.watching, ViewerState.raised), isFalse);
    expect(mustRejoin(Mode.watching, ViewerState.stage), isTrue);
    expect(mustRejoin(Mode.onStage, ViewerState.stage), isFalse);
    expect(mustRejoin(Mode.onStage, ViewerState.audience), isTrue);
  });

  test('the host comes first on the stage, then the guests by name', () {
    final order = stageOrder(const [
      OnStage('v-2.stage-b', 'bea'),
      OnStage('v-1.stage-a', 'Al', isLocal: true),
      OnStage('host', 'Host'),
    ]);
    expect(order.map((p) => p.identity), ['host', 'v-1.stage-a', 'v-2.stage-b']);
  });

  test('the hand button says what it does', () {
    expect(handLabel(ViewerState.audience), 'Raise hand');
    expect(handLabel(ViewerState.raised), 'Lower hand');
    expect(handLabel(ViewerState.stage), 'Leave the stage');
  });

  test('an unknown state is treated as the audience', () {
    expect(ViewerState.of('backstage'), ViewerState.audience);
    expect(ViewerState.of('stage'), ViewerState.stage);
  });
}
