// Pieces both screens use: a video tile and the countdown.
import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:purpleume/purpleume.dart';

import 'models.dart';

class VideoTile extends StatelessWidget {
  const VideoTile({super.key, required this.label, required this.publication});
  final String label;
  final TrackPublication? publication;

  @override
  Widget build(BuildContext context) {
    final track = publication?.track;
    final on = track != null && !(publication?.muted ?? true);
    return Padding(
      padding: const EdgeInsets.all(2),
      child: Stack(
        fit: StackFit.expand,
        children: [
          ColoredBox(
            color: Colors.black,
            child: on ? VideoView(track: track) : const Center(child: Text('Camera off', style: TextStyle(color: Colors.white))),
          ),
          Positioned(left: 8, bottom: 8, child: Text(label, style: const TextStyle(color: Colors.white))),
        ],
      ),
    );
  }
}

/// Counts down to the server's end time, four times a second.
class Countdown extends StatefulWidget {
  const Countdown({super.key, required this.clock, required this.endsAt});
  final ServerClock clock;
  final int endsAt;

  @override
  State<Countdown> createState() => _CountdownState();
}

class _CountdownState extends State<Countdown> {
  late final Timer _timer = Timer.periodic(const Duration(milliseconds: 250), (_) => setState(() {}));

  @override
  void dispose() {
    _timer.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Text(
        formatCountdown(widget.clock.remaining(widget.endsAt)),
        style: Theme.of(context).textTheme.displaySmall,
      );
}

String describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';
