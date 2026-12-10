// Everyone who is on camera: the host first, then the guests, with what
// moderation is doing to each video.
import 'package:material_ui/material_ui.dart';
import 'package:purpleume/purpleume.dart';

import 'stage_logic.dart';

class StageView extends StatelessWidget {
  const StageView({super.key, required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          // Viewers publish nothing: only the host and the guests have a camera.
          final cameras = <String, TrackPublication>{};
          for (final Participant p in [me, ...room.remoteParticipants.values]) {
            final pub = p.getPublication(TrackSource.camera);
            if (pub != null) cameras[p.identity] = pub;
          }
          final people = stageOrder([
            if (cameras.containsKey(me.identity)) OnStage(me.identity, 'You', isLocal: true),
            for (final p in room.remoteParticipants.values)
              if (cameras.containsKey(p.identity)) OnStage(p.identity, p.name ?? p.identity),
          ]);
          if (people.isEmpty) return const Center(child: Text('The stream has not started yet.'));
          return GridView.count(
            crossAxisCount: people.length == 1 ? 1 : 2,
            children: [for (final p in people) _Tile(label: p.name, pub: cameras[p.identity]!)],
          );
        },
      );
}

class _Tile extends StatelessWidget {
  const _Tile({required this.label, required this.pub});
  final String label;
  final TrackPublication pub;

  @override
  Widget build(BuildContext context) {
    // The SDK blurs a flagged video or covers it by itself; this says why.
    final notice = switch (pub.moderation) {
      TrackModerationState.flagged => 'Hidden by moderation',
      TrackModerationState.paused => 'Video is not being checked right now',
      _ => null,
    };
    return Padding(
      padding: const EdgeInsets.all(2),
      child: Stack(fit: StackFit.expand, children: [
        ColoredBox(color: Colors.black, child: VideoView(track: pub.track)),
        Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
        if (notice != null)
          Positioned(left: 8, top: 8, child: Text(notice, style: const TextStyle(color: Colors.white))),
      ]),
    );
  }
}
