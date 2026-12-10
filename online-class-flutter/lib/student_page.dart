// The student: watches with a token that cannot publish, raises a hand, and
// joins again with a token that can when the teacher allows them to speak.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'class_api.dart';
import 'class_logic.dart';
import 'lesson_view.dart';

class StudentPage extends StatefulWidget {
  const StudentPage({super.key, required this.server});
  final ClassServer server;

  @override
  State<StudentPage> createState() => _StudentPageState();
}

class _StudentPageState extends State<StudentPage> {
  Room? _room;
  bool _canPublish = false;
  bool _raised = false;
  bool _switching = false;
  Timer? _timer;
  String _status = 'Joining...';

  @override
  void initState() {
    super.initState();
    _connect(allowed: false);
    // The teacher's decisions reach the app through the server: ask every
    // 2 seconds.
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _check());
  }

  void _say(String status) {
    if (mounted) setState(() => _status = status);
  }

  // purpleume:excerpt start
  /// Joins with a token from the server, which decides whether it can
  /// publish. When it can, the app asks for the camera and the microphone
  /// (the SDK never asks) and publishes both.
  Future<void> _connect({required bool allowed}) async {
    if (allowed && defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    Room? room;
    try {
      room = await Room.connect(await widget.server.token(), options: ConnectOptions(getToken: widget.server.token));
      final joined = room;
      room.events.listen((e) => _onEvent(joined, e));
      final canPublish = room.localParticipant.permissions.canPublish;
      setState(() {
        _room = room;
        _canPublish = canPublish;
        _status = canPublish ? 'The teacher lets you speak: the class sees and hears you.' : 'Watching the class.';
      });
      if (canPublish) {
        await room.localParticipant.publishCamera();
        await room.localParticipant.publishMicrophone();
      }
    } catch (e) {
      await room?.disconnect();
      _say(e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e');
    }
  }
  // purpleume:excerpt end

  /// Asks the server whether the teacher changed their mind, and joins again
  /// with a new token when they did.
  Future<void> _check() async {
    if (_switching) return;
    try {
      final me = await widget.server.me();
      if (me.ended) return _say('The class has ended.');
      if (mounted) setState(() => _raised = me.raised);
      if (!mustRejoin(connectedCanPublish: _canPublish, allowed: me.allowed)) return;
      _switching = true;
      final old = _room;
      _room = null;
      await old?.disconnect();
      await _connect(allowed: me.allowed);
    } on ServerException catch (e) {
      _say(e.message);
    } finally {
      _switching = false;
    }
  }

  void _onEvent(Room room, RoomEvent e) {
    if (room != _room) return;
    switch (e) {
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[online-class] subscribed to ${track.source.value} of ${participant.identity}');
      case Disconnected(:final reason):
        if (reason == DisconnectReason.roomClosed) _say('The teacher ended the class.');
      default:
        break;
    }
  }

  Future<void> _hand() async {
    try {
      await widget.server.hand(!_raised);
      setState(() => _raised = !_raised);
      _say(_raised ? 'Your hand is up.' : 'Watching the class.');
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _room?.disconnect();
    unawaited(widget.server.leave().catchError((_) {}));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    final micMutedByServer = room?.localParticipant.getPublication(TrackSource.microphone)?.mutedByServer ?? false;
    return Scaffold(
      appBar: AppBar(title: Text('Class ${widget.server.code}')),
      body: SafeArea(
        child: Column(children: [
          Expanded(child: room == null ? const Center(child: CircularProgressIndicator()) : LessonView(room: room)),
          // Stopping mutes the student on the server at once, before the app
          // joins again; only the server can lift that mute.
          if (micMutedByServer) const Text('The teacher muted you.'),
          Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: FilledButton(
              onPressed: room == null || _canPublish ? null : _hand,
              child: Text(_raised ? 'Lower hand' : 'Raise hand'),
            ),
          ),
        ]),
      ),
    );
  }
}
