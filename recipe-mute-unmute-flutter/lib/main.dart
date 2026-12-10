// Mute and camera-off controls, and everyone's state on their tile.
//
// - Your buttons call `localParticipant.setMuted`. A muted track stays
//   published and sends nothing; the others see it as muted.
// - Each tile reads the publications: a microphone-off badge, and initials
//   instead of the video while the camera is off (lib/tile_state.dart).
// - A host (who joined with HOST_PASSCODE) long-presses a tile to mute that
//   person through the token server and the REST API. The muted person's app
//   sees `mutedByServer` and cannot unmute until the host lifts it.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'tile_state.dart';
import 'token_client.dart';

const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'mute-demo');

void main() => runApp(const MaterialApp(title: 'Mute and unmute', home: HomePage()));

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _name = TextEditingController(text: 'Flutter');
  final _room = TextEditingController(text: defaultRoom);
  final _passcode = TextEditingController();
  String _status = '';
  bool _busy = false;

  Future<void> _join() async {
    setState(() {
      _busy = true;
      _status = 'Connecting...';
    });
    final tokens = TokenClient(
      server: tokenServer(),
      passcode: _passcode.text,
      room: _room.text.trim(),
      name: _name.text.trim(),
    );
    Room? room;
    try {
      // The SDK never asks for permissions. Android asks here; iOS asks by
      // itself the first time the camera and the microphone start.
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      room = await Room.connect(await tokens.fetch(), options: ConnectOptions(getToken: tokens.fetch));
      if (!mounted) return;
      final left = await Navigator.of(context)
          .push<String>(MaterialPageRoute(builder: (_) => CallPage(room: room!, tokens: tokens)));
      setState(() => _status = left ?? '');
    } catch (e) {
      await room?.disconnect();
      setState(() => _status = describe(e));
    } finally {
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Mute and unmute')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
            TextField(controller: _room, decoration: const InputDecoration(labelText: 'Room')),
            TextField(
              controller: _passcode,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Passcode (CALL_PASSCODE, or HOST_PASSCODE for a host)'),
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: _busy ? null : _join, child: const Text('Join')),
            const SizedBox(height: 16),
            Text(_status),
          ],
        ),
      );
}

String describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.room, required this.tokens});
  final Room room;
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  StreamSubscription<RoomEvent>? _events;
  String _status = '';

  Room get room => widget.room;

  @override
  void initState() {
    super.initState();
    _events = room.events.listen((e) {
      switch (e) {
        // Your own track, muted or unmuted by the host through the server.
        case TrackMuted(:final participant, :final publication) when participant.isLocal:
          final pub = publication as LocalTrackPublication;
          _say(pub.mutedByServer
              ? 'The host muted your ${pub.source.value}.'
              : 'Your ${pub.source.value} is ${pub.muted ? 'off' : 'on'}.');
        case Disconnected(:final reason):
          if (mounted) Navigator.of(context).pop('Left the room: ${reason.value}');
        default:
          break;
      }
    });
    _publish();
  }

  void _say(String text) {
    if (!mounted) return;
    setState(() => _status = text);
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _publish() async {
    try {
      await room.localParticipant.publishCamera();
    } catch (e) {
      setState(() => _status = 'Camera: ${describe(e)}');
    }
    try {
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Microphone: ${describe(e)}');
    }
  }

  // purpleume:excerpt start
  /// Your own button. `mutedByPublisher` is your choice; `mutedByServer` is
  /// the host's, and only the server can lift it: `setMuted(pub, false)`
  /// throws `forbidden` meanwhile and changes nothing.
  Future<void> _toggle(LocalTrackPublication pub) async {
    try {
      await room.localParticipant.setMuted(pub, !pub.mutedByPublisher);
    } on PurpleumeException catch (e) {
      _say(e.code == PurpleumeErrorCode.forbidden
          ? 'The host muted your ${pub.source.value}. Only the host can turn it back on.'
          : describe(e));
    }
  }

  /// A host mutes someone else: the app asks the token server, which checks
  /// the host passcode and calls the REST API. The tile changes when the
  /// room reports the mute (`TrackMuted`), not here.
  Future<void> _hostMute(RemoteParticipant p, TrackSource source, bool muted) async {
    try {
      await widget.tokens.mute(p.identity, source.value, muted);
    } catch (e) {
      _say('$e');
    }
  }
  // purpleume:excerpt end

  Future<void> _hostMenu(RemoteParticipant p) async {
    final name = p.name ?? p.identity;
    await showModalBottomSheet<void>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            for (final source in [TrackSource.microphone, TrackSource.camera])
              for (final muted in [true, false])
                ListTile(
                  title: Text('${muted ? 'Mute' : 'Allow'} the ${source.value} of $name'),
                  onTap: () {
                    Navigator.of(context).pop();
                    _hostMute(p, source, muted);
                  },
                ),
          ],
        ),
      ),
    );
  }

  @override
  void dispose() {
    _events?.cancel();
    room.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(widget.tokens.host ? '${room.name} (host)' : room.name)),
        body: SafeArea(
          child: ListenableBuilder(
            listenable: room,
            builder: (context, _) {
              final me = room.localParticipant;
              final mic = me.getPublication(TrackSource.microphone);
              final camera = me.getPublication(TrackSource.camera);
              return Column(
                children: [
                  Expanded(
                    child: GridView.count(
                      crossAxisCount: 2,
                      children: [
                        _Tile(
                          name: 'You',
                          track: camera?.track,
                          state: TileState.of(name: 'You', micMuted: mic?.muted, cameraMuted: camera?.muted),
                        ),
                        for (final p in room.remoteParticipants.values) _remoteTile(p),
                      ],
                    ),
                  ),
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        _OwnButton(pub: mic, on: Icons.mic, off: Icons.mic_off, onTap: _toggle),
                        _OwnButton(pub: camera, on: Icons.videocam, off: Icons.videocam_off, onTap: _toggle),
                        const SizedBox(width: 16),
                        FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      );

  Widget _remoteTile(RemoteParticipant p) {
    final name = p.name ?? p.identity;
    final camera = p.getPublication(TrackSource.camera);
    final tile = _Tile(
      name: name,
      track: camera?.track,
      state: TileState.of(
        name: name,
        micMuted: p.getPublication(TrackSource.microphone)?.muted,
        cameraMuted: camera?.muted,
        hasVideo: camera?.track != null,
      ),
    );
    if (!widget.tokens.host) return tile;
    return GestureDetector(onLongPress: () => _hostMenu(p), child: tile);
  }
}

/// Your microphone or camera button. Its icon and label come from the
/// publication, so a mute from the server shows here too.
class _OwnButton extends StatelessWidget {
  const _OwnButton({required this.pub, required this.on, required this.off, required this.onTap});
  final LocalTrackPublication? pub;
  final IconData on;
  final IconData off;
  final void Function(LocalTrackPublication) onTap;

  @override
  Widget build(BuildContext context) {
    final p = pub;
    if (p == null) return IconButton(onPressed: null, icon: Icon(off));
    final b = ownButton(source: p.source.value, muted: p.muted, byServer: p.mutedByServer);
    return IconButton(
      tooltip: b.label,
      // Semantics for TalkBack and VoiceOver: the label says the state.
      icon: Icon(p.muted ? off : on, semanticLabel: b.label),
      color: p.mutedByServer ? Colors.red : null,
      onPressed: () => onTap(p),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.name, required this.track, required this.state});
  final String name;
  final Track? track;
  final TileState state;

  @override
  Widget build(BuildContext context) => Semantics(
        label: state.describe(name),
        excludeSemantics: true,
        child: Padding(
          padding: const EdgeInsets.all(2),
          child: Stack(
            fit: StackFit.expand,
            children: [
              ColoredBox(
                color: Colors.black,
                child: state.cameraOff
                    ? Center(
                        child: CircleAvatar(radius: 32, child: Text(state.initials, style: const TextStyle(fontSize: 24))),
                      )
                    : VideoView(track: track),
              ),
              Positioned(
                left: 8,
                bottom: 8,
                child: Row(
                  children: [
                    if (state.micOff) const Icon(Icons.mic_off, color: Colors.red, size: 18),
                    Text(name, style: const TextStyle(color: Colors.white)),
                  ],
                ),
              ),
            ],
          ),
        ),
      );
}
