// Random video chat in Flutter: strangers are paired one to one, with Next
// and Report. The server in server/ does the matching, the tokens, the
// reports and the moderation webhook; purpleUMe checks every video and blurs
// or hides what it flags.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'chat_api.dart';
import 'words.dart';

void main() => runApp(const MaterialApp(title: 'Random chat', home: RulesPage()));

/// The rules come first. The checkbox is a placeholder for your own terms
/// and age check (see the README).
class RulesPage extends StatefulWidget {
  const RulesPage({super.key});

  @override
  State<RulesPage> createState() => _RulesPageState();
}

class _RulesPageState extends State<RulesPage> {
  bool _accepted = false;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Random chat')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text('You will be paired with a stranger for a video call. Video is checked by moderation. '
                  'Press Report if someone breaks the rules: they are removed and kept out for a day.'),
              CheckboxListTile(
                value: _accepted,
                onChanged: (v) => setState(() => _accepted = v ?? false),
                title: const Text('I am an adult and I accept the rules'),
              ),
              FilledButton(
                onPressed: _accepted
                    ? () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChatPage()))
                    : null,
                child: const Text('Continue'),
              ),
            ],
          ),
        ),
      );
}

enum Phase { idle, searching, inCall, banned }

class ChatPage extends StatefulWidget {
  const ChatPage({super.key});

  @override
  State<ChatPage> createState() => _ChatPageState();
}

class _ChatPageState extends State<ChatPage> {
  final _server = RandomChatServer(serverUrl());
  Phase _phase = Phase.idle;
  Room? _room;
  String _status = 'Press Start to meet someone.';

  void _set(Phase phase, String status) {
    if (mounted) {
      setState(() {
        _phase = phase;
        _status = status;
      });
    }
  }

  Future<void> _start() async {
    // The SDK never asks for permissions. On Android the app asks before
    // publishing; iOS asks by itself the first time the camera starts.
    if (defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    await _search('Looking for someone...');
  }

  /// Asks the server once a second until it pairs us, then joins the room it
  /// made for the two. The token is all the app gets: the server picked the
  /// room and the identity.
  Future<void> _search(String status) async {
    _set(Phase.searching, status);
    while (mounted && _phase == Phase.searching) {
      final MatchAnswer answer;
      try {
        answer = await _server.match();
      } on ServerException catch (e) {
        return _set(Phase.idle, e.message);
      }
      switch (answer) {
        case Waiting():
          await Future<void>.delayed(const Duration(seconds: 1));
        case Slow():
          await Future<void>.delayed(const Duration(seconds: 5));
        case Banned():
          return _set(Phase.banned, 'You cannot be matched right now.');
        case Matched(:final token):
          if (_phase != Phase.searching) return;
          return _join(token);
      }
    }
  }

  // purpleume:excerpt start
  Future<void> _join(String token) async {
    Room? room;
    try {
      // With getToken, the SDK asks the server for a fresh token for the same
      // match when it has to reconnect.
      room = await Room.connect(token, options: ConnectOptions(getToken: _server.token));
      room.events.listen((e) => _onEvent(room!, e));
      _room = room;
      _set(Phase.inCall, 'Connected. Say hello.');
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } on PurpleumeException catch (e) {
      await room?.disconnect();
      _room = null;
      _set(Phase.idle, '${e.code.value}: ${e.message}');
    }
  }
  // purpleume:excerpt end

  void _onEvent(Room room, RoomEvent e) {
    if (room != _room) return;
    switch (e) {
      case TrackSubscribed(:final participant, :final track):
        debugPrint('[random-chat] subscribed to ${track.source.value} of ${participant.identity}');
      case ParticipantLeft(:final reason):
        // The other person pressed Next, closed the app, or was removed.
        _next(peerLeftMessage(reason));
      case Disconnected(:final reason, :final error):
        _room = null;
        final message = endedMessage(reason, error);
        if (message != null) _set(Phase.idle, message);
      default:
        break;
    }
  }

  /// Leaves the room and the match, and looks for the next person.
  Future<void> _next([String status = 'Looking for someone new...']) async {
    final room = _room;
    _room = null;
    await room?.disconnect();
    await _server.leave();
    await _search(status);
  }

  Future<void> _report() async {
    final ok = await _server.report();
    await _next(ok ? 'Reported. Looking for someone new...' : 'The report did not go through. Looking for someone new...');
  }

  Future<void> _stop() async {
    final room = _room;
    _room = null;
    _set(Phase.idle, 'Press Start to meet someone.');
    await room?.disconnect();
    await _server.leave();
  }

  @override
  void dispose() {
    _phase = Phase.idle;
    _room?.disconnect();
    unawaited(_server.leave());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: const Text('Random chat')),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: room == null
                  ? Center(child: _phase == Phase.searching ? const CircularProgressIndicator() : const SizedBox())
                  : _Call(room: room),
            ),
            Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Wrap(
                spacing: 8,
                children: switch (_phase) {
                  Phase.idle => [FilledButton(onPressed: _start, child: const Text('Start'))],
                  Phase.searching => [OutlinedButton(onPressed: _stop, child: const Text('Stop'))],
                  Phase.inCall => [
                      FilledButton(onPressed: _next, child: const Text('Next')),
                      OutlinedButton(onPressed: _report, child: const Text('Report')),
                      OutlinedButton(onPressed: _stop, child: const Text('Stop')),
                    ],
                  Phase.banned => const [],
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The other person large, your own preview in a corner. The room notifies
/// after every event, so this rebuilds from its state.
class _Call extends StatelessWidget {
  const _Call({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final peer = room.remoteParticipants.values.firstOrNull;
          final peerCamera = peer?.getPublication(TrackSource.camera);
          final myCamera = room.localParticipant.getPublication(TrackSource.camera);
          return Stack(
            fit: StackFit.expand,
            children: [
              ColoredBox(color: Colors.black, child: VideoView(track: peerCamera?.track)),
              if (peer == null) const Center(child: Text('Connecting...', style: TextStyle(color: Colors.white))),
              if (moderationNotice(peerCamera) case final notice?) _Notice(notice),
              Positioned(
                right: 12,
                bottom: 12,
                width: 110,
                height: 150,
                child: Stack(fit: StackFit.expand, children: [
                  ColoredBox(color: Colors.black54, child: VideoView(track: myCamera?.track)),
                  // Your own video is moderated too.
                  if (moderationNotice(myCamera) case final notice?) _Notice(notice),
                ]),
              ),
            ],
          );
        },
      );
}

class _Notice extends StatelessWidget {
  const _Notice(this.text);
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
