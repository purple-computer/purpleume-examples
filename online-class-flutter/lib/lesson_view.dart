// The lesson: the teacher's camera large, the students who may speak in a
// row under it, with what moderation is doing to each video.
import 'package:material_ui/material_ui.dart';
import 'package:purpleume/purpleume.dart';

import 'class_logic.dart';

class LessonView extends StatelessWidget {
  const LessonView({super.key, required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          TrackPublication? teacher;
          final speakers = <(String, TrackPublication)>[];
          for (final Participant p in [me, ...room.remoteParticipants.values]) {
            final pub = p.getPublication(TrackSource.camera);
            if (pub == null) continue;
            if (p.identity == teacherIdentity) {
              teacher = pub;
            } else {
              speakers.add((p.isLocal ? 'You' : (p.name ?? p.identity), pub));
            }
          }
          return Column(children: [
            Expanded(
              flex: 3,
              child: teacher == null
                  ? const Center(child: Text('Waiting for the teacher...'))
                  : _Tile(label: me.identity == teacherIdentity ? 'You' : 'Teacher', pub: teacher),
            ),
            if (speakers.isNotEmpty)
              Expanded(
                child: Row(children: [for (final (name, pub) in speakers) Expanded(child: _Tile(label: name, pub: pub))]),
              ),
          ]);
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
        if (notice != null) Positioned(left: 8, top: 8, child: Text(notice, style: const TextStyle(color: Colors.white))),
      ]),
    );
  }
}
