// The call: everyone's camera with signal bars on each tile, your own bars in
// the app bar, a Reconnecting overlay on your tile while the SDK restores the
// connection, and after 20 seconds of weak quality an offer to turn your
// camera off so your voice keeps going.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'quality.dart';
import 'token.dart';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.tokens});
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  final _board = QualityBoard();
  final _watch = PoorWatch();
  Room? _room;
  StreamSubscription<RoomEvent>? _sub;
  Timer? _tick;
  String _status = 'Connecting...';
  int? _attempt; // set while reconnecting
  bool _suggestCameraOff = false;
  bool _cameraOff = false;

  @override
  void initState() {
    super.initState();
    _join();
  }

  Future<void> _join() async {
    Room? room;
    try {
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      // getToken: the SDK asks for a fresh token when it has to reconnect.
      room = await Room.connect(await widget.tokens.fetch(), options: ConnectOptions(getToken: widget.tokens.fetch));
    } catch (e) {
      _leave(_describe(e));
      return;
    }
    if (!mounted) {
      await room.disconnect();
      return;
    }
    _sub = room.events.listen(_onEvent);
    // New tiles start from each participant's current quality.
    _board.set(room.localParticipant.identity, room.localParticipant.connectionQuality);
    for (final p in room.remoteParticipants.values) {
      _board.set(p.identity, p.connectionQuality);
    }
    // Quality events come only on a change: the timer lets a weak spell
    // reach 20 seconds without a new event.
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (_watch.check(DateTime.now())) setState(() => _suggestCameraOff = true);
    });
    setState(() {
      _room = room;
      _status = 'In ${room!.name}';
    });
    await _publishCamera();
    try {
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Microphone: ${_describe(e)}');
    }
  }

  Future<void> _publishCamera() async {
    try {
      await _room?.localParticipant.publishCamera();
      setState(() => _cameraOff = false);
    } catch (e) {
      setState(() => _status = 'Camera: ${_describe(e)}');
    }
  }

  Future<void> _turnCameraOff() async {
    // Unpublishing frees the uplink for the voice; the microphone stays on.
    await _room?.localParticipant.unpublishSource(TrackSource.camera);
    setState(() {
      _cameraOff = true;
      _suggestCameraOff = false;
    });
  }

  // purpleume:excerpt start
  void _onEvent(RoomEvent e) {
    final room = _room!;
    switch (e) {
      case ConnectionQualityChanged(:final participant, :final quality):
        // One handler for everyone: the event says whose quality changed.
        _board.set(participant.identity, quality);
        if (participant.isLocal && _watch.update(quality, DateTime.now())) {
          setState(() => _suggestCameraOff = true);
        }
        if (participant.isLocal && !isWeak(quality) && _suggestCameraOff) {
          setState(() => _suggestCameraOff = false);
        }
      case ParticipantJoined(:final participant):
        _board.set(participant.identity, participant.connectionQuality);
      case ParticipantLeft():
        _board.retain([room.localParticipant.identity, ...room.remoteParticipants.keys]);
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[connection-quality] subscribed ${participant.identity} ${track.source.value}');
      case Reconnecting(:final attempt):
        setState(() => _attempt = attempt);
      case Reconnected():
        // The SDK has caught up with the room: drop the ones who left meanwhile.
        _board.retain([room.localParticipant.identity, ...room.remoteParticipants.keys]);
        setState(() => _attempt = null);
      case Disconnected(:final reason):
        _leave('The call ended: ${reason.value}');
      default:
        break;
    }
  }
  // purpleume:excerpt end

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _leave(String message) {
    if (mounted) Navigator.of(context).pop(message);
  }

  @override
  void dispose() {
    _tick?.cancel();
    _sub?.cancel();
    _room?.disconnect();
    _board.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(
        title: Text(room?.name ?? 'Connecting...'),
        actions: [
          if (room != null)
            Padding(
              padding: const EdgeInsets.only(right: 16),
              child: QualityIcon(quality: _board.of(room.localParticipant.identity), isYou: true),
            ),
        ],
      ),
      body: SafeArea(
        child: room == null
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  Expanded(child: _Grid(room: room, board: _board, attempt: _attempt)),
                  if (_suggestCameraOff)
                    ListTile(
                      title: const Text('Your connection has been weak for 20 seconds.'),
                      subtitle: const Text('Turn your camera off so the others keep hearing you.'),
                      trailing: FilledButton(onPressed: _turnCameraOff, child: const Text('Turn camera off')),
                    ),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (_cameraOff) OutlinedButton(onPressed: _publishCamera, child: const Text('Camera on')),
                      FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                    ],
                  ),
                  Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                ],
              ),
      ),
    );
  }
}

/// The tiles. The grid rebuilds from the room's state (who is there, which
/// tracks); each icon listens to its own notifier from the board.
class _Grid extends StatelessWidget {
  const _Grid({required this.room, required this.board, required this.attempt});
  final Room room;
  final QualityBoard board;
  final int? attempt;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          return GridView.count(
            crossAxisCount: 2,
            children: [
              _Tile(
                label: 'You',
                track: me.getPublication(TrackSource.camera)?.track,
                quality: board.of(me.identity, me.connectionQuality),
                isYou: true,
                overlay: attempt == null ? null : 'Reconnecting (attempt $attempt)...',
              ),
              for (final p in room.remoteParticipants.values)
                _Tile(
                  label: p.name ?? p.identity,
                  track: p.getPublication(TrackSource.camera)?.track,
                  quality: board.of(p.identity, p.connectionQuality),
                  isYou: false,
                ),
            ],
          );
        },
      );
}

class _Tile extends StatelessWidget {
  const _Tile({required this.label, required this.track, required this.quality, required this.isYou, this.overlay});
  final String label;
  final Track? track;
  final ValueListenable<ConnectionQuality> quality;
  final bool isYou;
  final String? overlay;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(2),
        child: Stack(
          fit: StackFit.expand,
          children: [
            ColoredBox(color: Colors.black, child: VideoView(track: track)),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
            Positioned(right: 8, bottom: 8, child: QualityIcon(quality: quality, isYou: isYou)),
            if (overlay != null)
              ColoredBox(
                color: Colors.black54,
                child: Center(child: Text(overlay!, style: const TextStyle(color: Colors.white))),
              ),
          ],
        ),
      );
}

/// Three bars, lit by the quality, with a tooltip that says whose link is weak.
class QualityIcon extends StatelessWidget {
  const QualityIcon({super.key, required this.quality, required this.isYou});
  final ValueListenable<ConnectionQuality> quality;
  final bool isYou;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<ConnectionQuality>(
        valueListenable: quality,
        builder: (context, q, _) {
          final lit = barsFor(q);
          final color = isWeak(q) ? Colors.redAccent : Colors.lightGreenAccent;
          return Tooltip(
            message: describe(q, isYou: isYou),
            child: Semantics(
              label: 'quality ${q.value}',
              child: Row(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  for (var i = 0; i < 3; i++)
                    Container(
                      width: 5,
                      height: 6.0 + i * 5,
                      margin: const EdgeInsets.only(left: 2),
                      color: i < lit ? color : Colors.white24,
                    ),
                ],
              ),
            ),
          );
        },
      );
}
