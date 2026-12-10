// Switch the camera and the audio output during a call.
//
// - Flip: `localParticipant.switchCamera()` moves the published camera to the
//   other lens. The track stays the same, so nobody sees you leave and come
//   back.
// - Audio output: earpiece, speaker, wired headset or Bluetooth, through a
//   small platform channel (lib/audio_route.dart). The microphone follows the
//   output: a headset's own microphone is used while it plays the call.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'audio_route.dart';
import 'token_client.dart';

const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'devices-demo');

void main() => runApp(const MaterialApp(title: 'Device switch', home: HomePage()));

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
      final left = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => CallPage(room: room!)));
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
        appBar: AppBar(title: const Text('Device switch')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
            TextField(controller: _room, decoration: const InputDecoration(labelText: 'Room')),
            TextField(
              controller: _passcode,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Passcode (CALL_PASSCODE of the server)'),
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
  const CallPage({super.key, required this.room});
  final Room room;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  final _audio = AudioRouteChannel();
  StreamSubscription<AudioRoutes>? _routeChanges;
  StreamSubscription<RoomEvent>? _events;
  AudioRoutes _routes = AudioRoutes.none;
  CameraFacing _facing = CameraFacing.front;
  bool _flipping = false;
  String _status = '';

  Room get room => widget.room;

  @override
  void initState() {
    super.initState();
    _events = room.events.listen((e) {
      if (e is Disconnected && mounted) Navigator.of(context).pop('Left the room: ${e.reason.value}');
    });
    _routeChanges = _audio.changes().listen((r) => setState(() => _routes = r));
    _publish();
  }

  Future<void> _publish() async {
    try {
      await room.localParticipant.publishCamera(CameraOptions(facing: _facing));
    } catch (e) {
      setState(() => _status = 'Camera: ${describe(e)}');
    }
    try {
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Microphone: ${describe(e)}');
    }
    // The SDK has routed the call audio by now; show its choice.
    final routes = await _audio.current();
    if (mounted) setState(() => _routes = routes);
  }

  // purpleume:excerpt start
  /// The same camera track moves to the other lens: the others keep the
  /// same tile and see the new picture after a moment.
  Future<void> _flip() async {
    setState(() => _flipping = true);
    try {
      final facing = await room.localParticipant.switchCamera();
      setState(() => _facing = facing);
    } on PurpleumeException catch (e) {
      // deviceNotFound: a single camera (many tablets, the emulator's
      // default). notConnected: the camera is not published.
      setState(() => _status = e.code == PurpleumeErrorCode.deviceNotFound ? 'This device has one camera.' : describe(e));
    } finally {
      setState(() => _flipping = false);
    }
  }

  /// Plays the call on another output. The SDK picks one again when a
  /// headset connects or disconnects (Bluetooth, then wired, then the
  /// speaker); the change stream then shows its choice.
  Future<void> _chooseOutput(AudioOutput output) async {
    try {
      final routes = await _audio.choose(output);
      setState(() => _routes = routes);
    } catch (e) {
      setState(() => _status = 'Audio output: $e');
    }
  }
  // purpleume:excerpt end

  @override
  void dispose() {
    _routeChanges?.cancel();
    _events?.cancel();
    room.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(room.name)),
        body: SafeArea(
          child: ListenableBuilder(
            listenable: room,
            builder: (context, _) {
              final me = room.localParticipant;
              final camera = me.getPublication(TrackSource.camera);
              return Column(
                children: [
                  Expanded(
                    child: GridView.count(
                      crossAxisCount: 2,
                      children: [
                        _Tile(label: 'You (${_facing.value})', track: camera?.track),
                        for (final p in room.remoteParticipants.values)
                          _Tile(label: p.name ?? p.identity, track: p.getPublication(TrackSource.camera)?.track),
                      ],
                    ),
                  ),
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      alignment: WrapAlignment.center,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        OutlinedButton.icon(
                          onPressed: camera == null || _flipping ? null : _flip,
                          icon: const Icon(Icons.cameraswitch),
                          label: Text(_facing == CameraFacing.front ? 'Back camera' : 'Front camera'),
                        ),
                        _OutputMenu(routes: _routes, onChoose: _chooseOutput),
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
}

/// The output in use; a tap lists the others.
class _OutputMenu extends StatelessWidget {
  const _OutputMenu({required this.routes, required this.onChoose});
  final AudioRoutes routes;
  final void Function(AudioOutput) onChoose;

  @override
  Widget build(BuildContext context) {
    final label = Text('Audio: ${routes.current?.label ?? '...'}');
    if (!routes.canChoose) return OutlinedButton(onPressed: null, child: label);
    return PopupMenuButton<AudioOutput>(
      onSelected: onChoose,
      itemBuilder: (_) => [
        for (final o in routes.available)
          CheckedPopupMenuItem(value: o, checked: o == routes.current, child: Text(o.label)),
      ],
      child: Padding(padding: const EdgeInsets.all(12), child: label),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.label, required this.track});
  final String label;
  final Track? track;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(2),
        child: Stack(
          fit: StackFit.expand,
          children: [
            ColoredBox(color: Colors.black, child: VideoView(track: track)),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
          ],
        ),
      );
}
