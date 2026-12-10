// Searching, the call, Mute, Next, Report and Stop.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'api.dart';
import 'models.dart';

enum Phase { idle, searching, talking }

class VoicePage extends StatefulWidget {
  const VoicePage({super.key});

  @override
  State<VoicePage> createState() => _VoicePageState();
}

class _VoicePageState extends State<VoicePage> {
  final _api = VoiceApi(defaultServer(), PrefsDeviceStore());
  Phase _phase = Phase.idle;
  Room? _room;
  MatchResult? _match;
  Timer? _search;
  Timer? _waitForReturn;
  String _note = '';

  Future<void> _talk() async {
    // Voice only: the microphone is all the app asks for.
    if (defaultTargetPlatform == TargetPlatform.android) await Permission.microphone.request();
    _searchAgain();
  }

  void _searchAgain() {
    _search?.cancel();
    setState(() {
      _phase = Phase.searching;
      _match = null;
    });
    _search = Timer.periodic(const Duration(seconds: 1), (_) => _ask());
    _ask();
  }

  bool _asking = false;

  // purpleume:excerpt start
  /// Asks to be paired. Once the server pairs you, the answer carries a
  /// token for a new room, made for voice only: `maxResolution: 'audio'`
  /// and the microphone as the only source.
  Future<void> _ask() async {
    if (_asking || _phase != Phase.searching) return;
    _asking = true;
    try {
      final m = await _api.match();
      if (m.status == 'banned') {
        _stop(note: 'You cannot be matched right now.');
      } else if (m.matched && _phase == Phase.searching) {
        _search?.cancel();
        // getToken: the SDK asks for a fresh token when it reconnects.
        final room = await Room.connect(m.token!, options: ConnectOptions(getToken: _api.token));
        room.events.listen(_onEvent);
        setState(() {
          _room = room;
          _match = m;
          _phase = Phase.talking;
          _note = '';
        });
        await room.localParticipant.publishMicrophone();
      }
    } on ApiException catch (e) {
      setState(() => _note = e.message);
    } on PurpleumeException catch (e) {
      setState(() => _note = '${e.code.value}: ${e.message}');
      await _next();
    } finally {
      _asking = false;
    }
  }
  // purpleume:excerpt end

  void _onEvent(RoomEvent e) {
    switch (e) {
      case ParticipantJoined():
        // The stranger came back after a dropped connection.
        _waitForReturn?.cancel();
        setState(() => _note = '');
      case ParticipantLeft(:final reason):
        if (afterLeft(reason) == AfterLeft.waitForReturn) {
          setState(() => _note = 'Their connection dropped. Waiting for them...');
          _waitForReturn?.cancel();
          _waitForReturn = Timer(returnWindow, _next);
        } else {
          setState(() => _note = 'The stranger left.');
          _next();
        }
      case Reconnecting():
        setState(() => _note = 'Your connection dropped. Reconnecting...');
      case Reconnected():
        setState(() => _note = '');
      case Disconnected(:final reason) when reason != DisconnectReason.clientInitiated:
        // Removed from the room, for example after being reported.
        _stop(note: 'The call ended: ${reason.value}.');
      default:
        break;
    }
  }

  Future<void> _hangUp() async {
    _waitForReturn?.cancel();
    final room = _room;
    _room = null;
    await room?.disconnect();
    await _api.leave().catchError((_) {});
  }

  /// Next: leave this stranger and look for someone new.
  Future<void> _next() async {
    await _hangUp();
    if (mounted) _searchAgain();
  }

  /// Leaves first, then reports: the server still knows who the stranger
  /// was, bans their device and removes them from the room.
  Future<void> _report() async {
    _search?.cancel();
    final room = _room;
    _room = null;
    await room?.disconnect();
    try {
      await _api.report();
      setState(() => _note = 'Reported. They are out of the call.');
    } on ApiException catch (e) {
      setState(() => _note = e.message);
    }
    await _next();
  }

  Future<void> _stop({String note = ''}) async {
    _search?.cancel();
    await _hangUp();
    if (mounted) {
      setState(() {
        _phase = Phase.idle;
        _match = null;
        _note = note;
      });
    }
  }

  @override
  void dispose() {
    _search?.cancel();
    _waitForReturn?.cancel();
    _room?.disconnect();
    _api.leave().catchError((_) {});
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: const Text('Random voice')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            switch (_phase) {
              Phase.idle => FilledButton(onPressed: _talk, child: const Text('Talk')),
              Phase.searching => const Column(children: [CircularProgressIndicator(), SizedBox(height: 12), Text('Looking for someone...', textAlign: TextAlign.center)]),
              Phase.talking when room != null => _Call(room: room, me: _match!),
              Phase.talking => const SizedBox.shrink(),
            },
            const SizedBox(height: 16),
            if (_phase == Phase.talking && room != null)
              Wrap(
                alignment: WrapAlignment.center,
                spacing: 8,
                children: [
                  _MuteButton(room: room),
                  FilledButton(onPressed: _next, child: const Text('Next')),
                  OutlinedButton(onPressed: _report, child: const Text('Report')),
                ],
              ),
            if (_phase != Phase.idle) TextButton(onPressed: _stop, child: const Text('Stop')),
            if (_note.isNotEmpty) Text(_note, textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}

/// You and the stranger: nicknames, colours, and who is muted.
class _Call extends StatelessWidget {
  const _Call({required this.room, required this.me});
  final Room room;
  final MatchResult me;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final stranger = room.remoteParticipants.values.firstOrNull;
          final mic = stranger?.getPublication(TrackSource.microphone);
          return Column(
            children: [
              _Person(name: '${me.nickname} (you)', colour: me.colour, muted: room.localParticipant.getPublication(TrackSource.microphone)?.muted ?? false),
              const SizedBox(height: 12),
              stranger == null
                  ? const Text('Connecting to the stranger...')
                  : _Person(
                      name: stranger.name ?? 'Stranger',
                      colour: colourOfMetadata(stranger.metadata),
                      // A muted microphone is not a dropped call: say so.
                      muted: mic?.muted ?? false,
                      hearing: mic?.track != null,
                    ),
            ],
          );
        },
      );
}

class _Person extends StatelessWidget {
  const _Person({required this.name, required this.colour, required this.muted, this.hearing = true});
  final String name;
  final String? colour;
  final bool muted;
  final bool hearing;

  @override
  Widget build(BuildContext context) => ListTile(
        leading: CircleAvatar(backgroundColor: Color(colourValue(colour)), child: Text(name.isEmpty ? '?' : name[0])),
        title: Text(name),
        subtitle: Text(muted ? '(muted)' : (hearing ? 'On the call' : 'Joining...')),
      );
}

class _MuteButton extends StatelessWidget {
  const _MuteButton({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final me = room.localParticipant;
          final pub = me.getPublication(TrackSource.microphone);
          return OutlinedButton(
            onPressed: pub == null ? null : () => me.setMuted(pub, !pub.mutedByPublisher),
            child: Text(pub?.mutedByPublisher ?? false ? 'Unmute' : 'Mute'),
          );
        },
      );
}
