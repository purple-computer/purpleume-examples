// A video call in Flutter: get a token from the example's token server, join
// the room, publish the camera and the microphone, and show everyone's video.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

// The token server in server/. The Android emulator reaches it through
// `adb reverse`, the iOS Simulator directly. A phone cannot reach it: see the
// README.
const tokenServer = String.fromEnvironment('TOKEN_SERVER', defaultValue: 'http://127.0.0.1:3001');

void main() => runApp(const MaterialApp(title: 'Video call', home: CallPage()));

class CallPage extends StatefulWidget {
  const CallPage({super.key});

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  // Each device is a different participant. A second join with the same
  // identity would replace the first.
  final _identity = 'user-${Random().nextInt(1 << 30).toRadixString(36)}';
  Room? _room;
  String _status = '';
  bool _busy = false;

  Future<String> _getToken() async {
    final client = HttpClient();
    try {
      final req = await client.getUrl(Uri.parse('$tokenServer/token?identity=$_identity'));
      final res = await req.close();
      final body = jsonDecode(await res.transform(utf8.decoder).join()) as Map<String, dynamic>;
      if (res.statusCode != 200) throw Exception(body['error']);
      return body['token'] as String;
    } finally {
      client.close();
    }
  }

  Future<void> _join() async {
    setState(() {
      _busy = true;
      _status = 'Connecting...';
    });
    // purpleume:excerpt start
    Room? room;
    try {
      // The SDK never asks for permissions. On Android the app asks before
      // publishing; iOS asks by itself the first time the camera starts.
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      // With getToken, the SDK can fetch a new token when it has to reconnect.
      room = await Room.connect(await _getToken(), options: ConnectOptions(getToken: _getToken));
      room.events.listen(_onEvent);
      setState(() {
        _room = room;
        _status = 'Joined as $_identity';
      });
    } catch (e) {
      await room?.disconnect();
      setState(() {
        _room = null;
        _busy = false;
        _status = _describe(e);
      });
      return;
    }
    setState(() => _busy = false);
    // Without a camera (the iOS Simulator has none) you stay in the call and
    // still see and hear the others.
    try {
      await room.localParticipant.publishCamera();
    } catch (e) {
      setState(() => _status = 'Camera: ${_describe(e)}');
    }
    try {
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Microphone: ${_describe(e)}');
    }
    // purpleume:excerpt end
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  // Why the room ended, in words. `error.reason` is the server's finer reason.
  String _leftMessage(DisconnectReason reason, PurpleumeException? error) => error?.reason == 'spending_limit'
      ? 'The call ended: the account reached its monthly spending limit.'
      : 'Left the room: ${reason.value}';

  void _onEvent(RoomEvent e) {
    switch (e) {
      case Reconnecting():
        setState(() => _status = 'Reconnecting...');
      case Reconnected():
        setState(() => _status = 'Joined as $_identity');
      case Disconnected(:final reason, :final error):
        setState(() {
          _room = null;
          _status = _leftMessage(reason, error);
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
      appBar: AppBar(title: Text(room == null ? 'Video call' : room.name)),
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: room == null
                  ? Center(child: FilledButton(onPressed: _busy ? null : _join, child: const Text('Join')))
                  : _Call(room: room, onError: (message) => setState(() => _status = message)),
            ),
            Padding(padding: const EdgeInsets.all(12), child: Text(_status)),
          ],
        ),
      ),
    );
  }
}

/// Everyone's camera, yours first, and the buttons. The room notifies after
/// every event, so this rebuilds from its state.
class _Call extends StatelessWidget {
  const _Call({required this.room, required this.onError});
  final Room room;
  final void Function(String message) onError;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          final serverMuted = [TrackSource.microphone, TrackSource.camera]
              .where((s) => me.getPublication(s)?.mutedByServer ?? false)
              .map((s) => s.value)
              .toList();
          final tiles = <Widget>[
            _Tile(label: 'You', track: me.getPublication(TrackSource.camera)?.track),
            for (final p in room.remoteParticipants.values)
              _Tile(label: p.name ?? p.identity, track: p.getPublication(TrackSource.camera)?.track),
          ];
          return Column(
            children: [
              Expanded(child: GridView.count(crossAxisCount: 2, children: tiles)),
              if (serverMuted.isNotEmpty) Text('The server muted your ${serverMuted.join(' and ')}.'),
              Wrap(
                spacing: 8,
                children: [
                  _MuteButton(me: me, source: TrackSource.microphone, on: 'Mute', off: 'Unmute', onError: onError),
                  _MuteButton(me: me, source: TrackSource.camera, on: 'Camera off', off: 'Camera on', onError: onError),
                  FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                ],
              ),
            ],
          );
        },
      );
}

/// Mutes or unmutes one of your tracks. A muted track stays published and
/// sends nothing; the others see it as muted. The server can mute your track
/// too (a host, through the REST API). Only the server can lift that mute:
/// unmuting throws `forbidden` meanwhile.
class _MuteButton extends StatelessWidget {
  const _MuteButton({
    required this.me,
    required this.source,
    required this.on,
    required this.off,
    required this.onError,
  });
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
          ? 'The server muted your ${source.value}. Only the server can unmute it.'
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
            Positioned(
              left: 8,
              bottom: 8,
              child: Text(label, style: const TextStyle(color: Colors.white)),
            ),
          ],
        ),
      );
}
