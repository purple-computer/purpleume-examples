import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'messages.dart';

/// The two-person visit, the same for the patient and the clinician: the
/// other person large, you small in a corner, mute, camera off and leave.
/// The clinician also gets End visit. Leaving the page leaves the room.
class VisitCall extends StatefulWidget {
  const VisitCall({super.key, required this.title, required this.getToken, this.onEndVisit});
  final String title;

  /// Asks the clinic server for a token: to join, and again when the SDK
  /// reconnects, so a reconnection goes through the same check.
  final Future<String> Function() getToken;

  /// End visit, for the clinician: the server closes the room.
  final Future<void> Function()? onEndVisit;

  @override
  State<VisitCall> createState() => _VisitCallState();
}

class _VisitCallState extends State<VisitCall> {
  Room? _room;
  String _status = 'Connecting...';
  bool _reconnecting = false;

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
      room = await Room.connect(await widget.getToken(), options: ConnectOptions(getToken: widget.getToken));
      room.events.listen(_onEvent);
      if (!mounted) {
        await room.disconnect();
        return;
      }
      setState(() {
        _room = room;
        _status = '';
      });
    } catch (e) {
      await room?.disconnect();
      if (mounted) setState(() => _status = describeError(e));
      return;
    }
    for (final publish in [room.localParticipant.publishCamera, room.localParticipant.publishMicrophone]) {
      try {
        await publish();
      } catch (e) {
        if (mounted) setState(() => _status = describeError(e));
      }
    }
  }

  void _onEvent(RoomEvent e) {
    switch (e) {
      case TrackSubscribed(:final participant, :final publication):
        debugPrint('[visit] trackSubscribed ${participant.identity} ${publication.source.value}');
      case Reconnecting():
        setState(() => _reconnecting = true);
      case Reconnected():
        setState(() => _reconnecting = false);
      case Disconnected(:final reason, :final error):
        if (!mounted) return;
        setState(() {
          _room = null;
          _reconnecting = false;
          _status = describeLeft(reason, error);
        });
      default:
        break;
    }
  }

  @override
  void dispose() {
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: SafeArea(
        child: room == null
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_status, textAlign: TextAlign.center)))
            : ListenableBuilder(listenable: room, builder: (context, _) => _visit(room)),
      ),
    );
  }

  Widget _visit(Room room) {
    final me = room.localParticipant;
    final other = room.remoteParticipants.values.firstOrNull;
    final mic = me.getPublication(TrackSource.microphone);
    final cam = me.getPublication(TrackSource.camera);
    return Column(
      children: [
        if (_reconnecting) const LinearProgressIndicator(),
        if (_reconnecting) const Text('Reconnecting...'),
        Expanded(
          child: Stack(
            fit: StackFit.expand,
            children: [
              ColoredBox(
                color: Colors.black,
                child: other == null
                    ? const Center(child: Text('Waiting for the other person...', style: TextStyle(color: Colors.white)))
                    : VideoView(track: other.getPublication(TrackSource.camera)?.track),
              ),
              if (other != null)
                Positioned(
                  left: 12,
                  top: 12,
                  child: Text(other.name ?? other.identity, style: const TextStyle(color: Colors.white)),
                ),
              Positioned(
                right: 12,
                bottom: 12,
                width: 110,
                height: 150,
                child: ColoredBox(color: Colors.black54, child: VideoView(track: cam?.track)),
              ),
            ],
          ),
        ),
        if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
        Padding(
          padding: const EdgeInsets.all(8),
          child: Wrap(
            spacing: 8,
            alignment: WrapAlignment.center,
            children: [
              OutlinedButton(
                onPressed: mic == null ? null : () => _toggle(me, mic),
                child: Text(mic?.mutedByPublisher ?? false ? 'Unmute' : 'Mute'),
              ),
              OutlinedButton(
                onPressed: cam == null ? null : () => _toggle(me, cam),
                child: Text(cam?.mutedByPublisher ?? false ? 'Camera on' : 'Camera off'),
              ),
              if (widget.onEndVisit != null)
                FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: Colors.red),
                  onPressed: () => widget.onEndVisit!().catchError((Object e) => setState(() => _status = describeError(e))),
                  child: const Text('End visit'),
                ),
              FilledButton.tonal(onPressed: () => Navigator.of(context).pop(), child: const Text('Leave')),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _toggle(LocalParticipant me, LocalTrackPublication pub) async {
    try {
      await me.setMuted(pub, !pub.mutedByPublisher);
    } on PurpleumeException catch (e) {
      setState(() => _status = e.code == PurpleumeErrorCode.forbidden
          ? 'The server muted your ${pub.source.value}. Only the server can unmute it.'
          : describeError(e));
    }
  }
}
