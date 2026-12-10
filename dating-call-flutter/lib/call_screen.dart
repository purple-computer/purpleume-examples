// The call: the other person's video, your preview, Mute, Camera off, Hang
// up and Report, and the words over a video that moderation acts on. It
// joins the call's room when it is shown and leaves when it is gone.
import 'package:material_ui/material_ui.dart';
import 'package:purpleume/purpleume.dart';

import 'dating_api.dart';

class CallScreen extends StatefulWidget {
  const CallScreen({super.key, required this.server, required this.call, required this.onHangUp, required this.onReport});
  final DatingServer server;
  final CallView call;
  final Future<void> Function() onHangUp;
  final Future<void> Function() onReport;

  @override
  State<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<CallScreen> {
  Room? _room;
  String _status = 'Connecting...';

  @override
  void initState() {
    super.initState();
    _join();
  }

  // purpleume:excerpt start
  Future<void> _join() async {
    Room? room;
    // The server gives a token only to the two people in this call, only
    // once it was answered, for the call's room and your own identity.
    Future<String> getToken() => widget.server.token(widget.call.id);
    try {
      room = await Room.connect(await getToken(), options: ConnectOptions(getToken: getToken));
      if (!mounted) {
        await room.disconnect();
        return;
      }
      room.events.listen(_onEvent);
      setState(() {
        _room = room;
        _status = 'In a call with ${widget.call.peer.name}';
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
        debugPrint('[dating-call] subscribed to ${track.source.value} of ${participant.identity}');
      case ParticipantLeft(:final reason):
        // The server's answer to the next poll says why the call ended.
        _say(reason == 'kicked' || reason == 'banned'
            ? '${widget.call.peer.name} was removed from the call.'
            : '${widget.call.peer.name} left the call.');
      case Disconnected(:final reason):
        if (reason == DisconnectReason.kicked) _say('You were removed from the call.');
      default:
        break;
    }
  }
  // purpleume:excerpt end

  void _say(String status) {
    if (mounted) setState(() => _status = status);
  }

  @override
  void dispose() {
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Column(children: [
      Expanded(child: room == null ? const Center(child: CircularProgressIndicator()) : _Video(room: room)),
      Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
      Wrap(spacing: 8, children: [
        if (room != null) ...[
          _Toggle(room: room, source: TrackSource.microphone, on: 'Mute', off: 'Unmute'),
          _Toggle(room: room, source: TrackSource.camera, on: 'Camera off', off: 'Camera on'),
        ],
        FilledButton(onPressed: widget.onHangUp, child: const Text('Hang up')),
        OutlinedButton(onPressed: widget.onReport, child: const Text('Report')),
      ]),
      const SizedBox(height: 12),
    ]);
  }
}

/// Words over a video, or null. The SDK blurs a flagged video or covers it
/// by itself, your own preview included; this only says why.
String? moderationNotice(TrackPublication? pub) => switch (pub?.moderation) {
      TrackModerationState.flagged => 'Video hidden by moderation',
      TrackModerationState.paused => 'Video is not being checked right now',
      _ => null,
    };

class _Video extends StatelessWidget {
  const _Video({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final peerCamera = room.remoteParticipants.values.firstOrNull?.getPublication(TrackSource.camera);
          final myCamera = room.localParticipant.getPublication(TrackSource.camera);
          return Stack(fit: StackFit.expand, children: [
            ColoredBox(color: Colors.black, child: VideoView(track: peerCamera?.track)),
            if (moderationNotice(peerCamera) case final n?) _Label(n),
            Positioned(
              right: 12,
              bottom: 12,
              width: 110,
              height: 150,
              child: Stack(fit: StackFit.expand, children: [
                ColoredBox(color: Colors.black54, child: VideoView(track: myCamera?.track)),
                if (moderationNotice(myCamera) case final n?) _Label(n),
              ]),
            ),
          ]);
        },
      );
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.topCenter,
        child: Container(
          margin: const EdgeInsets.all(8),
          padding: const EdgeInsets.all(6),
          color: Colors.black87,
          child: Text(text, style: const TextStyle(color: Colors.white)),
        ),
      );
}

class _Toggle extends StatelessWidget {
  const _Toggle({required this.room, required this.source, required this.on, required this.off});
  final Room room;
  final TrackSource source;
  final String on;
  final String off;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          final pub = me.getPublication(source);
          return OutlinedButton(
            onPressed: pub == null ? null : () => me.setMuted(pub, !pub.mutedByPublisher),
            child: Text(pub?.mutedByPublisher ?? false ? off : on),
          );
        },
      );
}
