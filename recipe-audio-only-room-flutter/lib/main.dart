// An audio-only voice room. The token server signs every token with
// `maxResolution: 'audio'` and the microphone as the only source, so the room
// carries sound only and its minutes are billed at the audio rate. The app
// publishes the microphone and shows a list of members instead of video.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'members.dart';
import 'token_client.dart';

const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'voice-demo');

void main() => runApp(const MaterialApp(title: 'Voice room', home: HomePage()));

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _name = TextEditingController(text: 'Flutter');
  final _room = TextEditingController(text: defaultRoom);
  final _passcode = TextEditingController();
  String _status = '';
  bool _busy = false;

  Future<void> _join() async {
    setState(() {
      _busy = true;
      _status = 'Connecting...';
    });
    final tokens = TokenClient(
      server: tokenServer(),
      passcode: _passcode.text,
      room: _room.text.trim(),
      name: _name.text.trim(),
    );
    // purpleume:excerpt start
    Room? room;
    try {
      // The microphone only: no camera permission is asked for. The SDK
      // never asks by itself; iOS asks when the microphone first starts.
      if (defaultTargetPlatform == TargetPlatform.android) {
        final mic = await Permission.microphone.request();
        if (!mic.isGranted) throw const TokenException('Allow the microphone to talk in the room.');
      }
      // The token says maxResolution "audio" and sources ["microphone"]:
      // publishing a camera would be refused with `forbidden`.
      room = await Room.connect(await tokens.fetch(), options: ConnectOptions(getToken: tokens.fetch));
      await room.localParticipant.publishMicrophone();
      if (!mounted) return;
      final left = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => VoiceRoomPage(room: room!)));
      setState(() => _status = left ?? '');
    } catch (e) {
      await room?.disconnect();
      setState(() => _status = describe(e));
    } finally {
      setState(() => _busy = false);
    }
    // purpleume:excerpt end
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Voice room')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
            TextField(controller: _room, decoration: const InputDecoration(labelText: 'Room')),
            TextField(
              controller: _passcode,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Passcode (CALL_PASSCODE of the server)'),
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: _busy ? null : _join, child: const Text('Join')),
            const SizedBox(height: 16),
            Text(_status),
          ],
        ),
      );
}

String describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

class VoiceRoomPage extends StatefulWidget {
  const VoiceRoomPage({super.key, required this.room});
  final Room room;

  @override
  State<VoiceRoomPage> createState() => _VoiceRoomPageState();
}

class _VoiceRoomPageState extends State<VoiceRoomPage> {
  StreamSubscription<RoomEvent>? _events;
  String _status = '';

  Room get room => widget.room;

  @override
  void initState() {
    super.initState();
    _events = room.events.listen((e) {
      switch (e) {
        case ParticipantJoined(:final participant):
          setState(() => _status = '${participant.name ?? participant.identity} joined');
        case ParticipantLeft(:final participant):
          setState(() => _status = '${participant.name ?? participant.identity} left');
        case Disconnected(:final reason, :final error):
          if (!mounted) return;
          // A spending limit closes the room with this reason.
          Navigator.of(context).pop(error?.reason == 'spending_limit'
              ? 'The room ended: the account reached its monthly spending limit.'
              : 'Left the room: ${reason.value}');
        default:
          break;
      }
    });
  }

  Future<void> _toggleMic() async {
    final mic = room.localParticipant.getPublication(TrackSource.microphone);
    if (mic == null) return;
    try {
      await room.localParticipant.setMuted(mic, !mic.mutedByPublisher);
    } on PurpleumeException catch (e) {
      setState(() => _status = e.code == PurpleumeErrorCode.forbidden ? 'The server muted your microphone.' : describe(e));
    }
  }

  @override
  void dispose() {
    _events?.cancel();
    room.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(room.name)),
        body: SafeArea(
          // The room notifies after every event: the list rebuilds from it.
          child: ListenableBuilder(
            listenable: room,
            builder: (context, _) {
              final me = room.localParticipant;
              final myMic = me.getPublication(TrackSource.microphone);
              final members = sortMembers([
                Member(identity: me.identity, name: 'You', state: stateOf(myMic?.muted), isYou: true),
                for (final p in room.remoteParticipants.values)
                  Member(
                    identity: p.identity,
                    name: p.name ?? p.identity,
                    state: stateOf(p.getPublication(TrackSource.microphone)?.muted),
                  ),
              ]);
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Text(roomLine(count: members.length, reconnecting: room.state == RoomState.reconnecting)),
                  ),
                  Expanded(
                    child: ListView(
                      children: [
                        for (final m in members)
                          ListTile(
                            leading: CircleAvatar(child: Text(m.name.isEmpty ? '?' : m.name[0].toUpperCase())),
                            title: Text(m.name),
                            subtitle: Text(m.label),
                            trailing: Icon(m.state == MemberState.speaking ? Icons.mic : Icons.mic_off),
                          ),
                      ],
                    ),
                  ),
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        OutlinedButton.icon(
                          onPressed: myMic == null ? null : _toggleMic,
                          icon: Icon(myMic?.muted ?? true ? Icons.mic_off : Icons.mic),
                          label: Text(myMic?.mutedByPublisher ?? false ? 'Unmute' : 'Mute'),
                        ),
                        const SizedBox(width: 16),
                        FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      );
}
