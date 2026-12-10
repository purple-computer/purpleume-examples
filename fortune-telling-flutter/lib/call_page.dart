import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'reading_rules.dart';
import 'readings_api.dart';

/// The reading: the other person large, your camera small, the minutes so
/// far from the server, and End the reading. The server counts the minutes
/// from purpleUMe's webhooks, not from this screen.
class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.api, required this.readingId, required this.session});
  final ReadingsApi api;
  final String readingId;
  final String session;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  Room? _room;
  Reading? _reading;
  Timer? _poll;
  String _status = 'Connecting...';

  @override
  void initState() {
    super.initState();
    _join();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) async {
      try {
        final r = await widget.api.reading(widget.readingId, widget.session);
        if (mounted) setState(() => _reading = r);
      } catch (_) {}
    });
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
      // A token only once Stripe holds the payment and never after the end.
      // The SDK asks again through getToken when it reconnects, so an ended
      // reading cannot be joined again.
      Future<String> getToken() => widget.api.token(widget.readingId, widget.session);
      room = await Room.connect(await getToken(), options: ConnectOptions(getToken: getToken));
      room.events.listen(_onEvent);
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
      // The minutes start when both are in the room: purpleUMe sends
      // participant.joined and participant.left to the server, which counts
      // the seconds the reader and the client were there together.
    } on PurpleumeException catch (e) {
      if (mounted) setState(() => _status = '${e.code.value}: ${e.message}');
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
    // purpleume:excerpt end
    if (!mounted) {
      await room?.disconnect();
      return;
    }
    if (room != null) {
      final connected = room;
      setState(() {
        _room = connected;
        if (connected.localParticipant.publications.isNotEmpty) _status = '';
      });
    }
  }

  void _onEvent(RoomEvent e) {
    switch (e) {
      case TrackSubscribed(:final participant, :final publication):
        debugPrint('[reading] trackSubscribed ${participant.identity} ${publication.source.value}');
      case Moderation(:final state) when state == ModerationState.flagged:
        setState(() => _status = 'A video was hidden by moderation.');
      case Moderation(:final state) when state == ModerationState.paused:
        setState(() => _status = 'Moderation is paused: video is not being checked.');
      case Disconnected(:final reason, :final error):
        if (!mounted) return;
        setState(() {
          _room = null;
          _status = error?.reason == 'spending_limit'
              ? 'The call ended: the account reached its monthly spending limit.'
              : reason == DisconnectReason.roomClosed
                  ? 'The reading has ended.'
                  : 'Left the call: ${reason.value}';
        });
      default:
        break;
    }
  }

  @override
  void dispose() {
    _poll?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    final r = _reading;
    return Scaffold(
      appBar: AppBar(title: Text(r == null ? 'Reading' : '${r.minutesSoFar} of ${r.maxMinutes} min')),
      body: SafeArea(
        child: room == null
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_status, textAlign: TextAlign.center)))
            : ListenableBuilder(
                listenable: room,
                builder: (context, _) {
                  final me = room.localParticipant;
                  final other = room.remoteParticipants.values.firstOrNull;
                  final mic = me.getPublication(TrackSource.microphone);
                  return Column(
                    children: [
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
                            Positioned(
                              right: 12,
                              bottom: 12,
                              width: 110,
                              height: 150,
                              child: VideoView(track: me.getPublication(TrackSource.camera)?.track),
                            ),
                          ],
                        ),
                      ),
                      if (r != null) Padding(padding: const EdgeInsets.all(8), child: Text(describe(r))),
                      if (_status.isNotEmpty) Text(_status),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (mic != null)
                            OutlinedButton(
                              onPressed: () => me.setMuted(mic, !mic.mutedByPublisher),
                              child: Text(mic.mutedByPublisher ? 'Unmute' : 'Mute'),
                            ),
                          FilledButton(
                            style: FilledButton.styleFrom(backgroundColor: Colors.red),
                            onPressed: () async {
                              await widget.api.end(widget.readingId, widget.session);
                              if (context.mounted) Navigator.of(context).pop();
                            },
                            child: const Text('End the reading'),
                          ),
                        ],
                      ),
                    ],
                  );
                },
              ),
      ),
    );
  }
}
