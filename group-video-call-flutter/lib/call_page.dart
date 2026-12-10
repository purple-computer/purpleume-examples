import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'layout.dart';
import 'meeting_api.dart';
import 'messages.dart';

/// The meeting: a grid of everyone's camera with pages, a tap to spotlight
/// one person, and the buttons. Leaving the page leaves the meeting.
class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.api, required this.me});
  final MeetingApi api;
  final Attendee me;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  Room? _room;
  String _status = 'Connecting...';
  bool _reconnecting = false;
  String? _spotlight;
  int _page = 0;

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
      // The server checks the session and decides the room and the identity.
      // With getToken the SDK fetches a fresh token when it reconnects.
      Future<String> getToken() => widget.api.token(widget.me);
      room = await Room.connect(await getToken(), options: ConnectOptions(getToken: getToken));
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
    // Without a camera (the iOS Simulator has none) you stay in the meeting.
    for (final publish in [room.localParticipant.publishCamera, room.localParticipant.publishMicrophone]) {
      try {
        await publish();
      } catch (e) {
        if (mounted) setState(() => _status = describeError(e));
      }
    }
    // purpleume:excerpt end
  }

  void _onEvent(RoomEvent e) {
    switch (e) {
      case ParticipantJoined(:final participant):
        debugPrint('[meeting] joined ${participant.identity}');
      case TrackSubscribed(:final participant, :final publication):
        debugPrint('[meeting] trackSubscribed ${participant.identity} ${publication.source.value}');
      case Reconnecting():
        setState(() => _reconnecting = true);
      case Reconnected():
        setState(() => _reconnecting = false);
      case LimitExceeded(:final limit):
        setState(() => _status = 'A limit of the plan stopped this: $limit');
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
      appBar: AppBar(title: SelectableText(widget.me.meetingId)),
      body: SafeArea(
        child: Column(
          children: [
            if (_reconnecting)
              const MaterialBanner(content: Text('Reconnecting...'), actions: [SizedBox.shrink()]),
            Expanded(
              child: room == null
                  ? Center(child: Text(_status, textAlign: TextAlign.center))
                  : ListenableBuilder(listenable: room, builder: (context, _) => _meeting(room)),
            ),
            if (room != null && _status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
          ],
        ),
      ),
    );
  }

  Widget _meeting(Room room) {
    final me = room.localParticipant;
    final people = <Participant>[me, ...room.remoteParticipants.values];
    final spotlight = spotlightAmong(_spotlight, people.map((p) => p.identity));
    Widget tile(Participant p, {bool small = false}) => _Tile(
          participant: p,
          small: small,
          highlighted: p.identity == spotlight,
          onTap: () => setState(() => _spotlight = toggleSpotlight(spotlight, p.identity)),
        );

    final Widget body;
    if (spotlight != null) {
      // One person large, everyone else in a strip below.
      final big = people.firstWhere((p) => p.identity == spotlight);
      body = Column(
        children: [
          Expanded(child: tile(big)),
          SizedBox(
            height: 110,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                for (final p in people.where((p) => p.identity != spotlight))
                  SizedBox(width: 140, child: tile(p, small: true)),
              ],
            ),
          ),
        ],
      );
    } else {
      final page = pageOf(people, _page);
      final pages = pageCount(people.length);
      body = Column(
        children: [
          Expanded(
            child: LayoutBuilder(
              builder: (context, box) {
                final cols = columnsFor(page.items.length);
                final rows = (page.items.length / cols).ceil();
                return GridView.count(
                  crossAxisCount: cols,
                  childAspectRatio: (box.maxWidth / cols) / (box.maxHeight / rows),
                  physics: const NeverScrollableScrollPhysics(),
                  children: [for (final p in page.items) tile(p)],
                );
              },
            ),
          ),
          if (pages > 1)
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                IconButton(
                  onPressed: page.page > 0 ? () => setState(() => _page = page.page - 1) : null,
                  icon: const Icon(Icons.chevron_left),
                ),
                Text('${page.page + 1} / $pages'),
                IconButton(
                  onPressed: page.page < pages - 1 ? () => setState(() => _page = page.page + 1) : null,
                  icon: const Icon(Icons.chevron_right),
                ),
              ],
            ),
        ],
      );
    }

    return Column(
      children: [
        Expanded(child: body),
        _Controls(room: room, onError: (m) => setState(() => _status = m)),
      ],
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.participant, required this.small, required this.highlighted, required this.onTap});
  final Participant participant;
  final bool small;
  final bool highlighted;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = participant;
    final camera = p.getPublication(TrackSource.camera);
    final mic = p.getPublication(TrackSource.microphone);
    final label = p.isLocal ? 'You' : (p.name ?? p.identity);
    final dot = switch (p.connectionQuality) {
      ConnectionQuality.excellent || ConnectionQuality.good => Colors.green,
      ConnectionQuality.poor => Colors.orange,
      ConnectionQuality.lost => Colors.red,
    };
    return GestureDetector(
      onTap: onTap,
      child: Container(
        margin: const EdgeInsets.all(2),
        decoration: BoxDecoration(
          color: Colors.black,
          border: Border.all(color: highlighted ? Colors.amber : Colors.transparent, width: 3),
        ),
        child: Stack(
          fit: StackFit.expand,
          children: [
            if (camera?.track != null && !(camera!.muted)) VideoView(track: camera.track),
            Positioned(
              left: 6,
              bottom: 6,
              child: Row(
                children: [
                  Icon(Icons.circle, size: 10, color: dot),
                  const SizedBox(width: 4),
                  if (mic == null || mic.muted) const Icon(Icons.mic_off, size: 14, color: Colors.white),
                  Text(label, style: TextStyle(color: Colors.white, fontSize: small ? 11 : 14)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Mute, camera off, switch camera and leave. A muted track stays published
/// and sends nothing. While the server mutes a track, unmuting throws
/// `forbidden` until the server lifts its mute.
class _Controls extends StatelessWidget {
  const _Controls({required this.room, required this.onError});
  final Room room;
  final void Function(String message) onError;

  Future<void> _toggle(TrackSource source) async {
    final pub = room.localParticipant.getPublication(source);
    if (pub == null) return;
    try {
      await room.localParticipant.setMuted(pub, !pub.mutedByPublisher);
    } on PurpleumeException catch (e) {
      onError(e.code == PurpleumeErrorCode.forbidden
          ? 'The server muted your ${source.value}. Only the server can unmute it.'
          : describeError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final me = room.localParticipant;
    final mic = me.getPublication(TrackSource.microphone);
    final cam = me.getPublication(TrackSource.camera);
    return Wrap(
      spacing: 8,
      alignment: WrapAlignment.center,
      children: [
        IconButton.filledTonal(
          onPressed: mic == null ? null : () => _toggle(TrackSource.microphone),
          icon: Icon(mic?.mutedByPublisher ?? false ? Icons.mic_off : Icons.mic),
          tooltip: 'Mute',
        ),
        IconButton.filledTonal(
          onPressed: cam == null ? null : () => _toggle(TrackSource.camera),
          icon: Icon(cam?.mutedByPublisher ?? false ? Icons.videocam_off : Icons.videocam),
          tooltip: 'Camera',
        ),
        IconButton.filledTonal(
          onPressed: cam == null ? null : () => me.switchCamera().catchError((Object e) {
            onError(describeError(e));
            return CameraFacing.front;
          }),
          icon: const Icon(Icons.cameraswitch),
          tooltip: 'Switch camera',
        ),
        IconButton.filled(
          style: IconButton.styleFrom(backgroundColor: Colors.red),
          onPressed: () => Navigator.of(context).pop(),
          icon: const Icon(Icons.call_end),
          tooltip: 'Leave',
        ),
      ],
    );
  }
}
