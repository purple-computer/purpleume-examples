// The class: joins the room, publishes the camera and the microphone, and
// lays everyone out with the instructor on the stage.
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'class_api.dart';
import 'layout.dart';

class ClassPage extends StatefulWidget {
  const ClassPage({super.key, required this.api, required this.className});
  final ClassApi api;
  final String className;

  @override
  State<ClassPage> createState() => _ClassPageState();
}

class _ClassPageState extends State<ClassPage> {
  Room? _room;
  String _status = 'Connecting...';
  bool get _instructor => widget.api.role == Role.instructor;

  @override
  void initState() {
    super.initState();
    _join();
  }

  Future<void> _join() async {
    // purpleume:excerpt start
    Room? room;
    try {
      // The SDK never asks for permissions. On Android the app asks before
      // publishing; iOS asks by itself the first time the camera starts.
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      // The server makes the token from the session: the class room, your
      // identity (`instructor` for the instructor) and your name. With
      // getToken, the SDK fetches a new one when it has to reconnect.
      room = await Room.connect(await widget.api.token(), options: ConnectOptions(getToken: widget.api.token));
      room.events.listen(_onEvent);
      if (!mounted) {
        await room.disconnect();
        return;
      }
      setState(() {
        _room = room;
        _status = _instructor ? 'You lead the class.' : 'You are in the class.';
      });
    } catch (e) {
      await room?.disconnect();
      if (mounted) Navigator.of(context).pop(_describe(e));
      return;
    }
    // The instructor's camera fills the stage on every phone in the class;
    // members are on camera too, so the instructor can watch their form.
    // Without a camera (the iOS Simulator has none) you stay in the class.
    try {
      await room.localParticipant.publishCamera();
    } catch (e) {
      _say('Camera: ${_describe(e)}');
    }
    try {
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      _say('Microphone: ${_describe(e)}');
    }
    // purpleume:excerpt end
  }

  void _say(String message) {
    if (mounted) setState(() => _status = message);
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _onEvent(RoomEvent e) {
    switch (e) {
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[fitness-class] subscribed to ${track.source.value} of ${participant.identity}');
      case Reconnecting():
        _say('Reconnecting...');
      case Reconnected():
        _say('Back in the class.');
      case Disconnected(:final reason, :final error):
        if (mounted) Navigator.of(context).pop(leftMessage(reason, error));
      default:
        break;
    }
  }

  /// Class control goes through the server, which checks that you are the
  /// instructor and calls the REST API with its secret.
  Future<void> _control(Future<void> Function() action, String done) async {
    try {
      await action();
      _say(done);
    } on ClassApiException catch (e) {
      _say(e.message);
    }
  }

  void _memberMenu(Person member) => showModalBottomSheet<void>(
        context: context,
        builder: (sheet) => SafeArea(
          child: Wrap(children: [
            ListTile(title: Text(member.name)),
            ListTile(
              title: const Text('Unmute microphone'),
              onTap: () {
                Navigator.pop(sheet);
                _control(() => widget.api.unmute(member.identity), '${member.name} can speak again.');
              },
            ),
            ListTile(
              title: const Text('Remove from class'),
              onTap: () {
                Navigator.pop(sheet);
                _control(() => widget.api.remove(member.identity), '${member.name} was removed.');
              },
            ),
          ]),
        ),
      );

  @override
  void dispose() {
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.className),
        actions: [
          if (_instructor && room != null) ...[
            TextButton(
              onPressed: () => _control(() async {
                final n = await widget.api.muteMembers();
                _say('Muted $n members.');
              }, 'Muted the members.'),
              child: const Text('Mute all'),
            ),
            TextButton(
              onPressed: () => _control(widget.api.endClass, 'Ending the class...'),
              child: const Text('End class'),
            ),
          ],
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: room == null
                  ? const Center(child: CircularProgressIndicator())
                  : _Class(room: room, onMember: _instructor ? _memberMenu : null, onError: _say),
            ),
            Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          ],
        ),
      ),
    );
  }
}

/// The stage and the grid. The room notifies after every event, so this
/// rebuilds from its state.
class _Class extends StatelessWidget {
  const _Class({required this.room, required this.onMember, required this.onError});
  final Room room;
  final void Function(Person member)? onMember;
  final void Function(String message) onError;

  Track? _camera(String identity) {
    final me = room.localParticipant;
    final p = identity == me.identity ? me : room.remoteParticipants[identity];
    return p?.getPublication(TrackSource.camera)?.track;
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          final layout = arrange([
            Person(identity: me.identity, name: 'You', isLocal: true),
            for (final p in room.remoteParticipants.values) Person(identity: p.identity, name: p.name ?? p.identity),
          ]);
          final stage = layout.stage;
          final micMuted = me.getPublication(TrackSource.microphone)?.mutedByServer ?? false;
          return Column(
            children: [
              Expanded(
                flex: 3,
                child: stage == null
                    ? const Center(child: Text('Waiting for the instructor...'))
                    : _Tile(label: stage.isLocal ? 'You (instructor)' : stage.name, track: _camera(stage.identity)),
              ),
              Expanded(
                flex: 2,
                child: GridView.count(
                  crossAxisCount: gridColumns(layout.grid.length),
                  children: [
                    for (final p in layout.grid)
                      GestureDetector(
                        onTap: onMember == null || p.isLocal ? null : () => onMember!(p),
                        child: _Tile(label: p.name, track: _camera(p.identity)),
                      ),
                  ],
                ),
              ),
              if (micMuted) const Text('The instructor muted your microphone.'),
              Wrap(
                spacing: 8,
                children: [
                  _MuteButton(me: me, source: TrackSource.microphone, on: 'Mute', off: 'Unmute', onError: onError),
                  _MuteButton(me: me, source: TrackSource.camera, on: 'Camera off', off: 'Camera on', onError: onError),
                  FilledButton(onPressed: room.disconnect, child: const Text('Leave')),
                ],
              ),
            ],
          );
        },
      );
}

/// Mutes or unmutes one of your tracks. Only the server can lift a mute it
/// set: unmuting throws `forbidden` meanwhile.
class _MuteButton extends StatelessWidget {
  const _MuteButton({required this.me, required this.source, required this.on, required this.off, required this.onError});
  final LocalParticipant me;
  final TrackSource source;
  final String on;
  final String off;
  final void Function(String message) onError;

  Future<void> _toggle(LocalTrackPublication pub) async {
    try {
      await me.setMuted(pub, !pub.mutedByPublisher);
    } on PurpleumeException catch (e) {
      onError(e.code == PurpleumeErrorCode.forbidden
          ? 'The instructor muted your ${source.value}. Only the instructor can unmute it.'
          : '${e.code.value}: ${e.message}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final pub = me.getPublication(source);
    return OutlinedButton(
      onPressed: pub == null ? null : () => _toggle(pub),
      child: Text(pub?.mutedByPublisher ?? false ? off : on),
    );
  }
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
