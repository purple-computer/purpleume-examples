// Highlight who is speaking. The Flutter SDK plays the others' audio but
// gives the app no levels, so a small Go service (server/) joins the room as
// a listener, decides who is speaking and sends it over a WebSocket. Each
// tile listens to that set and draws a green border (lib/speaking.dart).
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'speaking.dart';
import 'token_client.dart';

const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'speaker-demo');

void main() => runApp(const MaterialApp(title: 'Active speaker', home: HomePage()));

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
      final feed = SpeakingFeed(server: tokens.server, room: room.name, passcode: tokens.passcode);
      if (!mounted) return;
      final left = await Navigator.of(context)
          .push<String>(MaterialPageRoute(builder: (_) => CallPage(room: room!, feed: feed)));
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
        appBar: AppBar(title: const Text('Active speaker')),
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
  const CallPage({super.key, required this.room, required this.feed});
  final Room room;
  final SpeakingFeed feed;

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
      if (e is Disconnected && mounted) Navigator.of(context).pop('Left the room: ${e.reason.value}');
    });
    widget.feed.start();
    _publish();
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

  @override
  void dispose() {
    widget.feed.close();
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
              // The service's listener is a participant too; it has no tile.
              final others = room.remoteParticipants.values.where((p) => p.identity != meterIdentity);
              return Column(
                children: [
                  Expanded(
                    child: GridView.count(
                      crossAxisCount: 2,
                      children: [
                        _Tile(
                          identity: me.identity,
                          label: 'You',
                          track: me.getPublication(TrackSource.camera)?.track,
                          speaking: widget.feed.speaking,
                        ),
                        for (final p in others)
                          _Tile(
                            identity: p.identity,
                            label: p.name ?? p.identity,
                            track: p.getPublication(TrackSource.camera)?.track,
                            speaking: widget.feed.speaking,
                          ),
                      ],
                    ),
                  ),
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                  ),
                ],
              );
            },
          ),
        ),
      );
}

class _Tile extends StatelessWidget {
  const _Tile({required this.identity, required this.label, required this.track, required this.speaking});
  final String identity;
  final String label;
  final Track? track;
  final ValueListenable<Set<String>> speaking;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(2),
        child: Stack(
          fit: StackFit.expand,
          children: [
            ColoredBox(color: Colors.black, child: VideoView(track: track)),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
            // Only this border rebuilds when the speakers change, not the
            // video or the grid.
            ValueListenableBuilder<Set<String>>(
              valueListenable: speaking,
              builder: (context, now, _) {
                final on = now.contains(identity);
                return Semantics(
                  label: on ? '$label is speaking' : null,
                  child: IgnorePointer(
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      decoration: BoxDecoration(
                        border: Border.all(color: on ? Colors.greenAccent : Colors.transparent, width: 4),
                      ),
                    ),
                  ),
                );
              },
            ),
          ],
        ),
      );
}
