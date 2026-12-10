// Ask for the camera and the microphone before a call, and handle a refusal.
//
// The home screen is a gate (lib/permission_gate.dart): it explains and asks,
// offers to join with the microphone only when the camera is refused, and
// sends the person to the system settings when the system will not ask
// again. It checks again when the app comes back from the settings. The call
// joins with a token that allows only the sources the person allowed, and
// says so when the device has no camera.
import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:purpleume/purpleume.dart';

import 'permission_gate.dart';
import 'token_client.dart';

const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'permissions-demo');

void main() => runApp(const MaterialApp(title: 'Permissions', home: GatePage()));

class GatePage extends StatefulWidget {
  const GatePage({super.key});

  @override
  State<GatePage> createState() => _GatePageState();
}

class _GatePageState extends State<GatePage> with WidgetsBindingObserver {
  final _permissions = PermissionService();
  final _name = TextEditingController(text: 'Flutter');
  final _room = TextEditingController(text: defaultRoom);
  final _passcode = TextEditingController();
  GateState? _state;
  String _status = '';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _check();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back from the system settings (or anything else): read the statuses again.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  Future<void> _check() async {
    final s = await _permissions.check();
    if (mounted) setState(() => _state = s);
  }

  Future<void> _ask() async {
    final s = await _permissions.request();
    if (mounted) setState(() => _state = s);
  }

  Future<void> _join(List<String> sources) async {
    setState(() {
      _busy = true;
      _status = 'Connecting...';
    });
    final tokens = TokenClient(
      server: tokenServer(),
      passcode: _passcode.text,
      room: _room.text.trim(),
      name: _name.text.trim(),
      sources: sources,
    );
    Room? room;
    try {
      room = await Room.connect(await tokens.fetch(), options: ConnectOptions(getToken: tokens.fetch));
      if (!mounted) return;
      final left = await Navigator.of(context)
          .push<String>(MaterialPageRoute(builder: (_) => CallPage(room: room!, sources: sources)));
      setState(() => _status = left ?? '');
    } catch (e) {
      await room?.disconnect();
      setState(() => _status = describe(e));
    } finally {
      setState(() => _busy = false);
    }
  }

  /// What the gate shows for each state: one line and the buttons.
  List<Widget> _gate(GateState s) {
    final settings = OutlinedButton(onPressed: _permissions.openSettings, child: const Text('Open settings'));
    final join = FilledButton(onPressed: _busy ? null : () => _join(s.sources), child: const Text('Join'));
    return switch (s.gate) {
      Gate.ask => [
          const Text('The call uses your camera and your microphone. The system asks you next.'),
          FilledButton(onPressed: _ask, child: const Text('Allow camera and microphone')),
        ],
      Gate.askAgain => [
          const Text('Without the microphone the others cannot hear you.'),
          FilledButton(onPressed: _ask, child: const Text('Ask again')),
        ],
      Gate.openSettings => [
          const Text('The microphone is off for this app. Turn it on in the settings, then come back.'),
          settings,
        ],
      Gate.microphoneOnly => [
          Text(s.cameraBlocked
              ? 'The camera is off for this app. Join with your microphone, or turn the camera on in the settings.'
              : 'You allowed the microphone only. Join without video, or allow the camera.'),
          FilledButton(onPressed: _busy ? null : () => _join(s.sources), child: const Text('Join without camera')),
          if (s.cameraBlocked) settings else OutlinedButton(onPressed: _ask, child: const Text('Allow camera')),
        ],
      Gate.ready => [const Text('Camera and microphone are allowed.'), join],
    };
  }

  @override
  Widget build(BuildContext context) {
    final s = _state;
    return Scaffold(
      appBar: AppBar(title: const Text('Camera and microphone')),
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
          if (s == null)
            const Center(child: CircularProgressIndicator())
          else
            for (final w in _gate(s)) Padding(padding: const EdgeInsets.only(bottom: 8), child: w),
          Text(_status),
        ],
      ),
    );
  }
}

String describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.room, required this.sources});
  final Room room;
  final List<String> sources;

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
    _publish();
  }

  /// Publishes what the person allowed. A missing camera or a permission
  /// taken back in the settings meanwhile is said in words, and the call
  /// goes on with what works.
  Future<void> _publish() async {
    if (widget.sources.contains('camera')) {
      try {
        await room.localParticipant.publishCamera();
      } on PurpleumeException catch (e) {
        setState(() => _status = switch (e.code) {
              PurpleumeErrorCode.deviceNotFound => 'No camera found on this device. You are in the call with your microphone.',
              PurpleumeErrorCode.deviceInUse => 'Another app is using the camera.',
              PurpleumeErrorCode.devicePermissionDenied => 'The camera permission was taken back.',
              _ => 'Camera: ${describe(e)}',
            });
      }
    } else {
      setState(() => _status = 'You joined with your microphone only.');
    }
    try {
      await room.localParticipant.publishMicrophone();
    } on PurpleumeException catch (e) {
      setState(() => _status = 'Microphone: ${describe(e)}');
    }
  }

  @override
  void dispose() {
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
            builder: (context, _) => Column(
              children: [
                Expanded(
                  child: GridView.count(
                    crossAxisCount: 2,
                    children: [
                      _Tile(label: 'You', track: room.localParticipant.getPublication(TrackSource.camera)?.track),
                      for (final p in room.remoteParticipants.values)
                        _Tile(label: p.name ?? p.identity, track: p.getPublication(TrackSource.camera)?.track),
                    ],
                  ),
                ),
                if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                ),
              ],
            ),
          ),
        ),
      );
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
            ColoredBox(
              color: Colors.black,
              child: track == null
                  ? const Center(child: Icon(Icons.videocam_off, color: Colors.white54, size: 40))
                  : VideoView(track: track),
            ),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
          ],
        ),
      );
}
