import 'package:flutter_test/flutter_test.dart';
import 'package:mute_unmute/tile_state.dart';

void main() {
  test('a muted microphone and an unpublished one both show the badge', () {
    expect(TileState.of(name: 'Ada', micMuted: true, cameraMuted: false).micOff, isTrue);
    expect(TileState.of(name: 'Ada', cameraMuted: false).micOff, isTrue);
    expect(TileState.of(name: 'Ada', micMuted: false, cameraMuted: false).micOff, isFalse);
  });

  test('the camera is off when muted, not published, or not received yet', () {
    expect(TileState.of(name: 'Ada', micMuted: false, cameraMuted: true).cameraOff, isTrue);
    expect(TileState.of(name: 'Ada', micMuted: false).cameraOff, isTrue);
    expect(TileState.of(name: 'Ada', cameraMuted: false, hasVideo: false).cameraOff, isTrue);
    expect(TileState.of(name: 'Ada', cameraMuted: false).cameraOff, isFalse);
  });

  test('initials', () {
    expect(initialsOf('Ada Lovelace'), 'AL');
    expect(initialsOf('  ada  '), 'A');
    expect(initialsOf('Grace Brewster Hopper'), 'GB');
    expect(initialsOf('   '), '?');
  });

  test('a mute from the server cannot be lifted from the button', () {
    expect(ownButton(source: 'microphone', muted: true, byServer: true),
        (label: 'Host muted your microphone', canToggle: false));
    expect(ownButton(source: 'microphone', muted: true, byServer: false),
        (label: 'Turn microphone on', canToggle: true));
    expect(ownButton(source: 'camera', muted: false, byServer: false), (label: 'Turn camera off', canToggle: true));
  });

  test('what a screen reader says', () {
    expect(TileState.of(name: 'Ada', micMuted: true, cameraMuted: false).describe('Ada'),
        'Ada, microphone off, camera on');
  });
}
