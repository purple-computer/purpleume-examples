import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'booking_rules.dart';
import 'consult_api.dart';

/// The paid call: the other person large, your camera small, the time left,
/// mute and camera. At the end of the slot the app leaves by itself, and the
/// server closes the room.
class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.api, required this.booking, required this.session});
  final ConsultApi api;
  final BookingView booking;
  final String session;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  Room? _room;
  Timer? _tick;
  String _status = 'Connecting...';

  DateTime get _now => DateTime.now().add(widget.booking.serverOffset);

  @override
  void initState() {
    super.initState();
    _join();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!_now.isBefore(widget.booking.end)) {
        _room?.disconnect();
        _tick?.cancel();
      }
      if (mounted) setState(() {});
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
      // The server gives a token only for a paid booking, only during its
      // time, and never valid past the end. The SDK asks again through
      // getToken when it reconnects, with the same check.
      Future<String> getToken() => widget.api.token(widget.booking.id, widget.session);
      room = await Room.connect(await getToken(), options: ConnectOptions(getToken: getToken));
      room.events.listen(_onEvent);
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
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
        debugPrint('[consultation] trackSubscribed ${participant.identity} ${publication.source.value}');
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
              : reason == DisconnectReason.roomClosed || !_now.isBefore(widget.booking.end)
                  ? 'The consultation has ended.'
                  : 'Left the call: ${reason.value}';
        });
      default:
        break;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: Text('${countdown(widget.booking.end.difference(_now))} left')),
      body: SafeArea(
        child: room == null
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_status, textAlign: TextAlign.center)))
            : ListenableBuilder(
                listenable: room,
                builder: (context, _) {
                  final me = room.localParticipant;
                  final other = room.remoteParticipants.values.firstOrNull;
                  final mic = me.getPublication(TrackSource.microphone);
                  final cam = me.getPublication(TrackSource.camera);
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
                            Positioned(right: 12, bottom: 12, width: 110, height: 150, child: VideoView(track: cam?.track)),
                          ],
                        ),
                      ),
                      if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                      Wrap(
                        spacing: 8,
                        children: [
                          if (mic != null)
                            OutlinedButton(
                              onPressed: () => me.setMuted(mic, !mic.mutedByPublisher),
                              child: Text(mic.mutedByPublisher ? 'Unmute' : 'Mute'),
                            ),
                          if (cam != null)
                            OutlinedButton(
                              onPressed: () => me.setMuted(cam, !cam.mutedByPublisher),
                              child: Text(cam.mutedByPublisher ? 'Camera on' : 'Camera off'),
                            ),
                          FilledButton.tonal(onPressed: () => Navigator.of(context).pop(), child: const Text('Leave')),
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
