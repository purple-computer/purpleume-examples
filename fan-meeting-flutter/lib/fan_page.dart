// The fan's screens: the ticket, the queue, the turn with its countdown, and
// thank you.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'api.dart';
import 'models.dart';
import 'widgets.dart';

class FanPage extends StatefulWidget {
  const FanPage({super.key});

  @override
  State<FanPage> createState() => _FanPageState();
}

class _FanPageState extends State<FanPage> {
  final _api = MeetApi(defaultServer());
  final _clock = ServerClock();
  final _code = TextEditingController();
  final _name = TextEditingController();
  Timer? _poll;
  Turn? _turn;
  Room? _room;
  bool _joining = false;
  bool _done = false;
  String _status = '';

  Future<void> _redeem() async {
    try {
      await _api.redeem(_code.text.trim(), _name.text.trim());
    } on ApiException catch (e) {
      setState(() => _status = e.message);
      return;
    }
    setState(() => _status = '');
    _check();
    _poll = Timer.periodic(const Duration(seconds: 2), (_) => _check());
  }

  /// Asks the server where the ticket stands. Each poll also moves the event
  /// on: the server calls the next fan, starts the countdown once the fan is
  /// in the room, and removes them when their time is up.
  Future<void> _check() async {
    final Turn turn;
    try {
      turn = await _api.turn();
    } on ApiException catch (e) {
      setState(() => _status = e.message);
      return;
    }
    // purpleume:excerpt start
    // Both apps count down to the server's end time, on the server's clock.
    _clock.sync(turn.now);
    setState(() => _turn = turn);
    switch (turn.stage) {
      case FanStage.called || FanStage.live when _room == null && !_joining:
        await _join();
      case FanStage.done:
        _finish();
      default:
        break;
    }
  }

  /// It is this fan's turn: the token is only given now, for 60 seconds.
  Future<void> _join() async {
    _joining = true;
    Room? room;
    try {
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      room = await Room.connect(await _api.fanToken(), options: ConnectOptions(getToken: _api.fanToken));
      room.events.listen(_onEvent);
      setState(() => _room = room);
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      // Without a camera the turn still runs: the talent hears you.
      setState(() => _status = describe(e));
    } finally {
      _joining = false;
    }
  }
  // purpleume:excerpt end

  void _onEvent(RoomEvent e) {
    switch (e) {
      // Time is up: the server removed this fan from the room, with a ban
      // so the token cannot bring them back.
      case Disconnected(:final reason):
        setState(() => _room = null);
        if (reason != DisconnectReason.clientInitiated) _finish();
      default:
        break;
    }
  }

  void _finish() {
    _poll?.cancel();
    _room?.disconnect();
    setState(() {
      _room = null;
      _done = true;
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final turn = _turn;
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: const Text('Your ticket')),
      body: SafeArea(
        child: _done
            ? const Center(child: Text('Thank you for coming!'))
            : room != null
                ? _Turn(room: room, turn: turn, clock: _clock, status: _status, onLeave: _finish)
                : ListView(
                    padding: const EdgeInsets.all(24),
                    children: [
                      if (turn == null) ...[
                        TextField(controller: _code, decoration: const InputDecoration(labelText: 'Ticket code')),
                        TextField(controller: _name, decoration: const InputDecoration(labelText: 'The name the talent will see'), maxLength: 30),
                        FilledButton(onPressed: _redeem, child: const Text('Join the queue')),
                      ] else
                        Text(switch (turn.stage) {
                          FanStage.waiting => 'You are number ${turn.position} in the queue. Keep this screen open.',
                          FanStage.called || FanStage.live => 'It is your turn. Joining...',
                          FanStage.missed => 'You missed your turn. Your ticket is still valid.',
                          FanStage.done => 'Thank you for coming!',
                        }),
                      if (turn?.stage == FanStage.missed) FilledButton(onPressed: _redeem, child: const Text('Queue again')),
                      if (_status.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_status)),
                    ],
                  ),
      ),
    );
  }
}

/// The turn: the talent large, yourself small, and the time left once the
/// server has seen you in the room.
class _Turn extends StatelessWidget {
  const _Turn({required this.room, required this.turn, required this.clock, required this.status, required this.onLeave});
  final Room room;
  final VoidCallback onLeave;
  final Turn? turn;
  final ServerClock clock;
  final String status;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final talent = room.remoteParticipants['talent'];
          final t = turn;
          return Column(
            children: [
              Expanded(child: VideoTile(label: talent?.name ?? 'Waiting for the talent', publication: talent?.getPublication(TrackSource.camera))),
              SizedBox(
                height: 160,
                child: Row(
                  children: [
                    SizedBox(width: 120, child: VideoTile(label: 'You', publication: room.localParticipant.getPublication(TrackSource.camera))),
                    Expanded(
                      child: Center(
                        child: t != null && t.stage == FanStage.live
                            ? Countdown(clock: clock, endsAt: t.endsAt)
                            : Text('Your ${t?.turnSeconds ?? ''} seconds start when you are in.'),
                      ),
                    ),
                  ],
                ),
              ),
              if (status.isNotEmpty) Text(status),
              TextButton(onPressed: onLeave, child: const Text('Leave')),
            ],
          );
        },
      );
}
