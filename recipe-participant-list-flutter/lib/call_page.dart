// The call, with a live list of who is in it: you first, then everyone else
// in the order they came, each with a microphone and camera badge and a
// connection quality dot, and a line when someone leaves.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'roster.dart';
import 'token.dart';

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.tokens});
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  final _roster = Roster();
  final _lines = <String>[];
  Room? _room;
  StreamSubscription<RoomEvent>? _sub;
  bool _reconnecting = false;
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
    // Room.connect returns with remoteParticipants already filled:
    // ParticipantJoined fires only for people who come later.
    _sync(room);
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

  static DeviceState _badge(TrackPublication? pub) => pub == null
      ? DeviceState.off
      : pub.muted
          ? DeviceState.muted
          : DeviceState.on;

  // purpleume:excerpt start
  static Member _member(Participant p) => Member(
        identity: p.identity,
        name: p.name ?? p.identity,
        isYou: p.isLocal,
        mic: _badge(p.getPublication(TrackSource.microphone)),
        camera: _badge(p.getPublication(TrackSource.camera)),
        quality: p.connectionQuality,
      );

  /// The room's state after an event, as rows. Only rows that changed notify.
  List<Member> _sync(Room room) =>
      _roster.sync([_member(room.localParticipant), ...room.remoteParticipants.values.map(_member)]);

  void _onEvent(RoomEvent e) {
    final room = _room!;
    switch (e) {
      case ParticipantLeft(:final participant, :final reason):
        _sync(room);
        _addLine(leftLine(participant.name ?? participant.identity, reason));
      case Reconnecting():
        setState(() => _reconnecting = true);
      case Reconnected():
        // The SDK has caught up with the room: newcomers are added, people
        // who left meanwhile are dropped with a line.
        for (final m in _sync(room)) {
          _addLine(leftLine(m.name, null));
        }
        setState(() => _reconnecting = false);
      case Disconnected(:final reason):
        _leave('The call ended: ${reason.value}');
      default:
        // Joins, tracks published or muted, quality: the rows follow the room.
        _sync(room);
    }
  }
  // purpleume:excerpt end

  void _addLine(String line) => setState(() {
        _lines.insert(0, line);
        if (_lines.length > 3) _lines.removeLast();
      });

  Future<void> _toggleMic() async {
    final pub = _room?.localParticipant.getPublication(TrackSource.microphone);
    if (pub == null) return;
    try {
      // Muted, not unpublished: the others see "muted", not "off".
      await _room!.localParticipant.setMuted(pub, !pub.mutedByPublisher);
      _sync(_room!);
    } on PurpleumeException catch (e) {
      setState(() => _status = _describe(e));
    }
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _leave(String message) {
    if (mounted) Navigator.of(context).pop(message);
  }

  @override
  void dispose() {
    _sub?.cancel();
    _room?.disconnect();
    _roster.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(
        title: ListenableBuilder(
          listenable: _roster,
          builder: (context, _) => Text(room == null ? 'Connecting...' : '${room.name} (${_roster.length})'),
        ),
      ),
      body: SafeArea(
        child: room == null
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  SizedBox(height: 150, child: _Strip(room: room)),
                  Expanded(
                    // Greyed out while reconnecting: it may be out of date.
                    child: Opacity(opacity: _reconnecting ? 0.4 : 1, child: _List(roster: _roster)),
                  ),
                  for (final line in _lines) Text(line),
                  Wrap(
                    spacing: 8,
                    children: [
                      OutlinedButton(onPressed: _toggleMic, child: const Text('Mute / unmute')),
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

/// The list rebuilds when someone joins or leaves; each row rebuilds when
/// that row changes.
class _List extends StatelessWidget {
  const _List({required this.roster});
  final Roster roster;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: roster,
        builder: (context, _) {
          final ids = roster.identities;
          return ListView.builder(
            itemCount: ids.length,
            itemBuilder: (context, i) => ValueListenableBuilder<Member>(
              key: ValueKey(ids[i]),
              valueListenable: roster.row(ids[i]),
              builder: (context, m, _) => ListTile(
                leading: Icon(Icons.circle, size: 14, color: _qualityColor(m.quality), semanticLabel: m.quality.value),
                title: Text(m.isYou ? '${m.name} (you)' : m.name),
                subtitle: Text('mic ${m.mic.name}, camera ${m.camera.name}'),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(m.mic == DeviceState.on ? Icons.mic : Icons.mic_off),
                    Icon(m.camera == DeviceState.on ? Icons.videocam : Icons.videocam_off),
                  ],
                ),
              ),
            ),
          );
        },
      );

  static Color _qualityColor(ConnectionQuality q) => switch (q) {
        ConnectionQuality.excellent || ConnectionQuality.good => Colors.green,
        ConnectionQuality.poor => Colors.orange,
        ConnectionQuality.lost => Colors.red,
      };
}

/// Small video of everyone, for the call itself.
class _Strip extends StatelessWidget {
  const _Strip({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final tracks = [
            room.localParticipant.getPublication(TrackSource.camera)?.track,
            for (final p in room.remoteParticipants.values) p.getPublication(TrackSource.camera)?.track,
          ];
          return ListView(
            scrollDirection: Axis.horizontal,
            children: [
              for (final t in tracks)
                Padding(
                  padding: const EdgeInsets.all(2),
                  child: SizedBox(width: 200, child: ColoredBox(color: Colors.black, child: VideoView(track: t))),
                ),
            ],
          );
        },
      );
}
