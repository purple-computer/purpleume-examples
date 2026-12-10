// The call, and what it shows while the SDK reconnects: a banner with the
// attempt number, the video dimmed, a short line when the call is back, and
// an end screen with the right next step when the call is over for good.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'connection.dart';
import 'token.dart';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.tokens});
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  Room? _room;
  StreamSubscription<RoomEvent>? _sub;
  String? _banner; // while reconnecting
  String _line = 'Connecting...';
  EndScreen? _end; // once the room is over

  @override
  void initState() {
    super.initState();
    _join();
  }

  Future<void> _join() async {
    setState(() {
      _end = null;
      _line = 'Connecting...';
    });
    Room room;
    try {
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      // The token lasts two minutes. A reconnect is a join: once the first
      // token has expired, the SDK calls getToken, which asks the server
      // again with the seat, so the reconnect is the same participant.
      room = await Room.connect(
        await widget.tokens.fetch(),
        options: ConnectOptions(
          getToken: widget.tokens.fetch,
          // The defaults, written out to show where to tune them.
          reconnect: const ReconnectPolicy(maxAttempts: 10, initialDelayMs: 300, maxDelayMs: 5000),
        ),
      );
    } catch (e) {
      setState(() => _end = EndScreen('Could not join', _describe(e), canRejoin: true, networkTest: true));
      return;
    }
    _sub = room.events.listen(_onEvent);
    setState(() {
      _room = room;
      _line = 'In ${room.name}';
    });
    // Publishing apart from joining: a drop while publishing shows a line
    // instead of ending a call the SDK can still bring back.
    for (final publish in [room.localParticipant.publishCamera, room.localParticipant.publishMicrophone]) {
      try {
        await publish();
      } catch (e) {
        if (mounted) setState(() => _line = _describe(e));
      }
    }
  }

  // purpleume:excerpt start
  void _onEvent(RoomEvent e) {
    switch (e) {
      case Reconnecting(:final attempt, :final delayMs):
        setState(() => _banner = reconnectingText(attempt, delayMs));
      case Reconnected(:final resumed):
        setState(() {
          _banner = null;
          _line = reconnectedText(resumed);
        });
      case Disconnected(:final reason, :final error):
        // Final: a room object is single-use. Rejoin connects a new one.
        _sub?.cancel();
        setState(() {
          _room = null;
          _banner = null;
          _end = endScreenFor(reason, error);
        });
      default:
        break;
    }
  }
  // purpleume:excerpt end

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  @override
  void dispose() {
    _sub?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    final end = _end;
    return Scaffold(
      appBar: AppBar(title: Text(room?.name ?? widget.tokens.room)),
      body: SafeArea(
        child: end != null
            ? _End(screen: end, onRejoin: _join, onClose: () => Navigator.of(context).pop(end.title))
            : room == null
                ? const Center(child: CircularProgressIndicator())
                : Column(
                    children: [
                      if (_banner != null)
                        MaterialBanner(
                          content: Text(_banner!),
                          leading: const Icon(Icons.wifi_off),
                          actions: const [SizedBox.shrink()],
                        ),
                      // Dimmed while the SDK reconnects: the last frames are not live.
                      Expanded(child: Opacity(opacity: _banner == null ? 1 : 0.4, child: _Videos(room: room))),
                      FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                      Padding(padding: const EdgeInsets.all(8), child: Text(_line)),
                    ],
                  ),
      ),
    );
  }
}

/// Everyone's camera, yours first. Each VideoView is keyed by its track sid:
/// after a reconnect as a new session the sids change, and the old views go
/// away instead of keeping a frozen picture.
class _Videos extends StatelessWidget {
  const _Videos({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) => GridView.count(
          crossAxisCount: 2,
          children: [
            _Tile(label: 'You', track: room.localParticipant.getPublication(TrackSource.camera)?.track),
            for (final p in room.remoteParticipants.values)
              _Tile(label: p.name ?? p.identity, track: p.getPublication(TrackSource.camera)?.track),
          ],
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
            ColoredBox(color: Colors.black, child: VideoView(key: ValueKey(track?.sid), track: track)),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
          ],
        ),
      );
}

class _End extends StatelessWidget {
  const _End({required this.screen, required this.onRejoin, required this.onClose});
  final EndScreen screen;
  final VoidCallback onRejoin;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(screen.title, style: Theme.of(context).textTheme.titleLarge),
            if (screen.body.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(screen.body)),
            if (screen.networkTest)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: SelectableText('Network test: https://purpleume.com/network-test/'),
              ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 8,
              children: [
                if (screen.canRejoin) FilledButton(onPressed: onRejoin, child: const Text('Rejoin')),
                OutlinedButton(onPressed: onClose, child: const Text('Close')),
              ],
            ),
          ],
        ),
      );
}
