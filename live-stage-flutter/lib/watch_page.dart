// The viewer: watching with a view-only token, raising a hand, and joining
// again on stage and back. Camera and microphone are asked for only when the
// host brings this viewer on stage.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'stage_api.dart';
import 'stage_logic.dart';
import 'stage_view.dart';

class WatchPage extends StatefulWidget {
  const WatchPage({super.key, required this.server, required this.name});
  final StageServer server;
  final String name;

  @override
  State<WatchPage> createState() => _WatchPageState();
}

class _WatchPageState extends State<WatchPage> {
  Room? _room;
  Mode _mode = Mode.watching;
  ViewerState _state = ViewerState.audience;
  Timer? _timer;
  bool _switching = false;
  String _status = 'Joining...';

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    try {
      final (state, token) = await widget.server.join(widget.name);
      await _connect(state, token);
    } on ServerException catch (e) {
      _say(e.message);
    }
    // While the hand is up or the viewer is on stage, ask where they are
    // every 2 seconds: that is how the app learns the host's decision.
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _check());
  }

  void _say(String status) {
    if (mounted) setState(() => _status = status);
  }

  // purpleume:excerpt start
  /// Joins with the token the server chose for where the viewer is now. On
  /// stage, the app asks for the camera and the microphone first (the SDK
  /// never asks), then publishes both.
  Future<void> _connect(ViewerState state, String token) async {
    final mode = state == ViewerState.stage ? Mode.onStage : Mode.watching;
    if (mode == Mode.onStage && defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    Room? room;
    try {
      room = await Room.connect(token, options: ConnectOptions(getToken: () async => (await widget.server.token()).$2));
      final joined = room;
      room.events.listen((e) => _onEvent(joined, e));
      setState(() {
        _room = room;
        _mode = mode;
        _state = state;
        _status = mode == Mode.onStage ? 'You are on stage: everyone sees and hears you.' : 'Watching.';
      });
      if (mode == Mode.onStage) {
        await room.localParticipant.publishCamera();
        await room.localParticipant.publishMicrophone();
      }
    } on PurpleumeException catch (e) {
      await room?.disconnect();
      _say('${e.code.value}: ${e.message}');
    }
  }
  // purpleume:excerpt end

  /// A token's grants are fixed for its connection: moving between the
  /// audience and the stage means leaving and joining again with a new one.
  Future<void> _rejoin() async {
    if (_switching) return;
    _switching = true;
    try {
      final old = _room;
      _room = null;
      await old?.disconnect();
      final (state, token) = await widget.server.token();
      await _connect(state, token);
    } on ServerException catch (e) {
      _say(e.message);
    } finally {
      _switching = false;
    }
  }

  Future<void> _check() async {
    if (_state == ViewerState.audience && _mode == Mode.watching) return;
    try {
      final state = await widget.server.me();
      if (!mounted) return;
      setState(() => _state = state);
      if (mustRejoin(_mode, state)) await _rejoin();
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  void _onEvent(Room room, RoomEvent e) {
    if (room != _room) return;
    switch (e) {
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[live-stage] subscribed to ${track.source.value} of ${participant.identity}');
      case Disconnected(:final reason):
        // The host sent this guest back (their stage identity was removed),
        // or moderation removed them: join again to watch.
        if (reason == DisconnectReason.kicked) {
          _say('You are back in the audience.');
          _rejoin();
        } else if (reason != DisconnectReason.clientInitiated) {
          _say('The stream ended: ${reason.value}');
        }
      default:
        break;
    }
  }

  Future<void> _hand() async {
    try {
      if (_state == ViewerState.stage) {
        await widget.server.leaveStage();
        await _rejoin();
      } else {
        final state = await widget.server.hand(_state == ViewerState.audience);
        setState(() => _state = state);
        _say(state == ViewerState.raised ? 'Your hand is up. The host can bring you on stage.' : 'Watching.');
      }
    } on ServerException catch (e) {
      _say(e.message);
    }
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
      appBar: AppBar(title: const Text('Live')),
      body: SafeArea(
        child: Column(children: [
          Expanded(child: room == null ? const Center(child: CircularProgressIndicator()) : StageView(room: room)),
          Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: FilledButton(onPressed: room == null ? null : _hand, child: Text(handLabel(_state))),
          ),
        ]),
      ),
    );
  }
}
