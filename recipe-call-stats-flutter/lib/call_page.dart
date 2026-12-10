// The call, with a stats panel over it: round trip, packet loss, bitrates up
// and down, the network path and the node, from Room.getStats every two
// seconds while the panel is open, with a one-minute round-trip sparkline and
// a Copy diagnostics button.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'stats.dart';
import 'token.dart';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.tokens});
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  final _history = StatsHistory();
  Room? _room;
  StreamSubscription<RoomEvent>? _sub;
  Timer? _poll;
  String _status = 'Connecting...';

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
    setState(() {
      _room = room;
      _status = 'In ${room!.name}';
    });
    for (final publish in [room.localParticipant.publishCamera, room.localParticipant.publishMicrophone]) {
      try {
        await publish();
      } catch (e) {
        setState(() => _status = _describe(e));
      }
    }
  }

  // purpleume:excerpt start
  /// Opens or closes the panel. Nothing is polled while it is closed.
  void _togglePanel() {
    if (_poll != null) {
      _poll!.cancel();
      setState(() => _poll = null);
      return;
    }
    _sample();
    setState(() => _poll = Timer.periodic(const Duration(seconds: 2), (_) => _sample()));
  }

  Future<void> _sample() async {
    final room = _room;
    // getStats needs a connected room; while reconnecting the panel keeps
    // its last values.
    if (room == null || room.state != RoomState.connected) return;
    try {
      final s = await room.getStats();
      if (!mounted || _poll == null) return;
      debugPrint('[call-stats] rtt=${formatRtt(s.rttMs)} loss=${formatLoss(s.packetLoss)} '
          'up=${formatKbps(s.bitrateUp)} down=${formatKbps(s.bitrateDown)} path=${formatPath(s.connectionType)}');
      setState(() => _history.add(s));
    } on PurpleumeException catch (e) {
      setState(() => _status = 'Stats: ${_describe(e)}');
    }
  }
  // purpleume:excerpt end

  void _onEvent(RoomEvent e) {
    switch (e) {
      case Reconnecting():
        setState(() => _status = 'Reconnecting...');
      case Reconnected():
        // Rates from before the reconnect would mislead.
        setState(() {
          _history.clear();
          _status = 'In ${_room!.name}';
        });
      case Disconnected(:final reason):
        _leave('The call ended: ${reason.value}');
      default:
        break;
    }
  }

  Future<void> _copy() async {
    final room = _room!;
    await Clipboard.setData(ClipboardData(
      text: diagnosticsReport(
        room: room.name,
        roomSid: room.sid,
        info: room.connectionInfo,
        quality: room.localParticipant.connectionQuality,
        samples: _history.samples,
      ),
    ));
    setState(() => _status = 'Diagnostics copied (${_history.samples.length} samples)');
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _leave(String message) {
    if (mounted) Navigator.of(context).pop(message);
  }

  @override
  void dispose() {
    // No getStats on a closed room.
    _poll?.cancel();
    _sub?.cancel();
    _room?.disconnect();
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
            IconButton(
              tooltip: _poll == null ? 'Show stats' : 'Hide stats',
              icon: Icon(_poll == null ? Icons.query_stats : Icons.close),
              onPressed: _togglePanel,
            ),
        ],
      ),
      body: SafeArea(
        child: room == null
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  Expanded(
                    child: Stack(
                      children: [
                        _Videos(room: room),
                        if (_poll != null)
                          Positioned(
                            left: 8,
                            right: 8,
                            top: 8,
                            child: _Panel(room: room, history: _history, onCopy: _copy),
                          ),
                      ],
                    ),
                  ),
                  FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                  Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                ],
              ),
      ),
    );
  }
}

/// Everyone's camera, yours first.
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
            ColoredBox(color: Colors.black, child: VideoView(track: track)),
            Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
          ],
        ),
      );
}

class _Panel extends StatelessWidget {
  const _Panel({required this.room, required this.history, required this.onCopy});
  final Room room;
  final StatsHistory history;
  final VoidCallback onCopy;

  @override
  Widget build(BuildContext context) {
    final s = history.latest;
    const red = TextStyle(color: Colors.redAccent, fontWeight: FontWeight.bold);
    const plain = TextStyle(color: Colors.white);
    Widget row(String name, String value, {bool high = false}) => Row(
          children: [
            Expanded(child: Text(name, style: plain)),
            Text(value, style: high ? red : plain),
          ],
        );
    return Material(
      color: Colors.black87,
      borderRadius: BorderRadius.circular(8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            row('Round trip', formatRtt(s?.rttMs), high: rttHigh(s?.rttMs)),
            row('Packet loss', formatLoss(s?.packetLoss), high: lossHigh(s?.packetLoss)),
            row('Sending', s == null ? '-' : formatKbps(s.bitrateUp)),
            row('Receiving', s == null ? '-' : formatKbps(s.bitrateDown)),
            row('Path', formatPath(s?.connectionType)),
            row('Node', room.connectionInfo.via.value),
            row('Quality (SDK)', room.localParticipant.connectionQuality.value),
            const SizedBox(height: 8),
            SizedBox(
              height: 40,
              width: double.infinity,
              child: CustomPaint(painter: _Sparkline(history.rttSeries)),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(onPressed: onCopy, child: const Text('Copy diagnostics')),
            ),
          ],
        ),
      ),
    );
  }
}

/// The round trips of the last minute as a line, scaled to the largest.
class _Sparkline extends CustomPainter {
  _Sparkline(this.values);
  final List<double> values;

  @override
  void paint(Canvas canvas, Size size) {
    if (values.length < 2) return;
    final top = values.reduce((a, b) => a > b ? a : b).clamp(rttLimitMs / 3, double.infinity);
    final path = Path();
    for (var i = 0; i < values.length; i++) {
      final x = size.width * i / (values.length - 1);
      final y = size.height - size.height * (values[i] / top).clamp(0, 1);
      i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = Colors.lightBlueAccent
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2,
    );
  }

  @override
  bool shouldRepaint(_Sparkline old) => !listEquals(old.values, values);
}
