// The host: goes live with the camera, sees the raised hands, brings viewers
// on stage and sends them back.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'stage_api.dart';
import 'stage_view.dart';

class HostPage extends StatefulWidget {
  const HostPage({super.key, required this.server});
  final StageServer server;

  @override
  State<HostPage> createState() => _HostPageState();
}

class _HostPageState extends State<HostPage> {
  Room? _room;
  Timer? _timer;
  List<StageEntry> _hands = const [];
  List<StageEntry> _stage = const [];
  String _status = 'Going live...';

  @override
  void initState() {
    super.initState();
    _goLive();
    // The raised hands and the stage, every 2 seconds.
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
  }

  Future<void> _goLive() async {
    if (defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    Room? room;
    try {
      room = await Room.connect(await widget.server.hostToken(), options: ConnectOptions(getToken: widget.server.hostToken));
      room.events.listen(_onEvent);
      setState(() {
        _room = room;
        _status = 'You are live.';
      });
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      await room?.disconnect();
      _say(e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e');
    }
  }

  void _onEvent(RoomEvent e) {
    switch (e) {
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[live-stage] subscribed to ${track.source.value} of ${participant.identity}');
      case Disconnected(:final reason):
        if (reason != DisconnectReason.clientInitiated) _say('The stream ended: ${reason.value}');
      default:
        break;
    }
  }

  Future<void> _refresh() async {
    try {
      final (hands, stage) = await widget.server.stage();
      if (mounted) {
        setState(() {
          _hands = hands;
          _stage = stage;
        });
      }
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  Future<void> _do(Future<void> Function() action) async {
    try {
      await action();
      await _refresh();
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  void _say(String status) {
    if (mounted) setState(() => _status = status);
  }

  @override
  void dispose() {
    _timer?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: const Text('Hosting')),
      body: SafeArea(
        child: Column(children: [
          Expanded(flex: 3, child: room == null ? const Center(child: CircularProgressIndicator()) : StageView(room: room)),
          Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          Expanded(
            flex: 2,
            child: ListView(children: [
              for (final g in _stage)
                ListTile(
                  title: Text('${g.name} (on stage)'),
                  trailing: OutlinedButton(onPressed: () => _do(() => widget.server.sendBack(g.id)), child: const Text('Send back')),
                ),
              for (final h in _hands)
                ListTile(
                  title: Text(h.name),
                  trailing: FilledButton(onPressed: () => _do(() => widget.server.bring(h.id)), child: const Text('Bring on stage')),
                ),
              if (_hands.isEmpty && _stage.isEmpty) const ListTile(title: Text('No hands raised.')),
            ]),
          ),
        ]),
      ),
    );
  }
}
