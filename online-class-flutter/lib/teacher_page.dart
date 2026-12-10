// The teacher: camera and microphone, the class code, the students with
// their raised hands, Allow to speak and Stop, and End class.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'class_api.dart';
import 'class_logic.dart';
import 'lesson_view.dart';

class TeacherPage extends StatefulWidget {
  const TeacherPage({super.key, required this.server});
  final ClassServer server;

  @override
  State<TeacherPage> createState() => _TeacherPageState();
}

class _TeacherPageState extends State<TeacherPage> {
  Room? _room;
  Timer? _timer;
  List<String> _hands = const [];
  String _status = 'Starting the class...';

  @override
  void initState() {
    super.initState();
    _start();
    _timer = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
  }

  Future<void> _start() async {
    if (defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    Room? room;
    try {
      room = await Room.connect(await widget.server.token(), options: ConnectOptions(getToken: widget.server.token));
      room.events.listen(_onEvent);
      setState(() {
        _room = room;
        _status = 'Give the students the code ${widget.server.code}.';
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
        debugPrint('[online-class] subscribed to ${track.source.value} of ${participant.identity}');
      case Disconnected(:final reason):
        if (reason != DisconnectReason.clientInitiated && mounted) Navigator.of(context).pop();
      default:
        break;
    }
  }

  Future<void> _refresh() async {
    try {
      final hands = await widget.server.hands();
      if (mounted) setState(() => _hands = hands);
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  Future<void> _speak(Student s, bool allowed) async {
    try {
      await widget.server.speak(s.identity, allowed);
      _say(allowed ? '${s.name} may speak.' : '${s.name} is back to listening.');
      await _refresh();
    } on ServerException catch (e) {
      _say(e.message);
    }
  }

  Future<void> _end() async {
    try {
      await widget.server.endClass();
      if (mounted) Navigator.of(context).pop();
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
      appBar: AppBar(
        title: Text('Class ${widget.server.code}'),
        actions: [TextButton(onPressed: _end, child: const Text('End class'))],
      ),
      body: SafeArea(
        child: Column(children: [
          Expanded(flex: 3, child: room == null ? const Center(child: CircularProgressIndicator()) : LessonView(room: room)),
          Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          Expanded(
            flex: 2,
            child: room == null
                ? const SizedBox()
                : ListenableBuilder(
                    listenable: room,
                    builder: (context, _) {
                      final people = room.remoteParticipants.values;
                      final students = roster(
                        {for (final p in people) p.identity: p.name ?? p.identity},
                        _hands,
                        // A student who may speak publishes a camera.
                        {for (final p in people) if (p.getPublication(TrackSource.camera) != null) p.identity},
                      );
                      if (students.isEmpty) return const Center(child: Text('No students yet.'));
                      return ListView(children: [
                        for (final s in students)
                          ListTile(
                            title: Text(s.raised ? '${s.name} (hand up)' : s.name),
                            trailing: s.speaking
                                ? OutlinedButton(onPressed: () => _speak(s, false), child: const Text('Stop'))
                                : FilledButton(onPressed: () => _speak(s, true), child: const Text('Allow to speak')),
                          ),
                      ]);
                    },
                  ),
          ),
        ]),
      ),
    );
  }
}
