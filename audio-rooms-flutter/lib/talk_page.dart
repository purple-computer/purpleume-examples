import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'stage.dart';
import 'talks_api.dart';

/// One talk, for the host, a speaker or a listener. A change of role is a new
/// token: the app leaves and joins again with it.
class TalkPage extends StatefulWidget {
  const TalkPage({super.key, required this.api, required this.talkId, required this.session, this.topic});
  final TalksApi api;
  final String talkId;

  /// The host's session, or the listener's for this talk.
  final String session;

  /// Set for the host: the topic goes into the host's token.
  final String? topic;

  @override
  State<TalkPage> createState() => _TalkPageState();
}

class _TalkPageState extends State<TalkPage> {
  Room? _room;
  Role _role = Role.listener;
  String? _invite;
  bool _handUp = false;
  List<Hand> _hands = [];
  Timer? _timer;
  String _status = 'Connecting...';

  bool get _isHost => widget.topic != null;

  @override
  void initState() {
    super.initState();
    _connect();
    _timer = Timer.periodic(const Duration(seconds: 3), (_) => _poll());
  }

  /// Joins with a token for the role the server decides. With an invitation
  /// of the host, that is a speaker; without, a listener.
  Future<void> _connect({String? invite}) async {
    final old = _room;
    setState(() => _room = null);
    await old?.disconnect();
    Room? room;
    try {
      // purpleume:excerpt start
      final first = await widget.api.token(widget.talkId, widget.session, invite: invite, topic: widget.topic);
      // A listener's token allows no publishing, and every token is audio
      // only. On a reconnection the SDK asks for a fresh token the same way.
      Future<String> getToken() async =>
          (await widget.api.token(widget.talkId, widget.session, invite: invite, topic: widget.topic)).token;
      room = await Room.connect(first.token, options: ConnectOptions(getToken: getToken));
      room.events.listen((e) => _onEvent(room!, e));
      final role = roleOf(room.localParticipant.metadata);
      if (role != Role.listener) {
        // The SDK never asks for the microphone permission by itself.
        if (defaultTargetPlatform == TargetPlatform.android) await Permission.microphone.request();
        await room.localParticipant.publishMicrophone();
      }
      // purpleume:excerpt end
      if (!mounted) {
        await room.disconnect();
        return;
      }
      setState(() {
        _room = room;
        _role = role;
        _invite = null;
        _handUp = false;
        _status = '';
      });
      debugPrint('[talk] joined as ${role.name}');
    } catch (e) {
      await room?.disconnect();
      if (mounted) setState(() => _status = e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e');
    }
  }

  void _onEvent(Room room, RoomEvent e) {
    switch (e) {
      case TrackSubscribed(:final participant, :final publication):
        debugPrint('[talk] trackSubscribed ${participant.identity} ${publication.source.value}');
      case Disconnected(:final reason):
        // Our own disconnect when the role changes is not the end.
        if (!mounted || _room != room) return;
        setState(() {
          _room = null;
          _status = switch (reason) {
            DisconnectReason.kicked => 'The host removed you from this talk.',
            DisconnectReason.roomClosed => 'The talk has ended.',
            _ => 'Left the talk: ${reason.value}',
          };
        });
      default:
        break;
    }
  }

  /// Every few seconds: the host reads the raised hands; a listener or a
  /// speaker asks whether the host invited them or sent them back.
  Future<void> _poll() async {
    if (_room == null) return;
    try {
      if (_isHost) {
        final hands = await widget.api.hands(widget.talkId, widget.session);
        if (mounted) setState(() => _hands = hands);
        return;
      }
      final state = await widget.api.me(widget.talkId, widget.session);
      switch (nextStep(role: _role, invite: state.invite, audience: state.audience)) {
        case StageStep.offerStage:
          if (mounted) setState(() => _invite = state.invite);
        case StageStep.backToAudience:
          await _connect();
        case StageStep.none:
          break;
      }
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _hostAction(String action, String identity, {bool? muted, bool? ban}) async {
    try {
      await widget.api.act(widget.talkId, widget.session, action, identity, muted: muted, ban: ban);
      await _poll();
    } catch (e) {
      setState(() => _status = '$e');
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(title: Text(widget.topic ?? 'Talk')),
      body: SafeArea(
        child: room == null
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_status, textAlign: TextAlign.center)))
            : ListenableBuilder(listenable: room, builder: (context, _) => _talk(room)),
      ),
    );
  }

  Widget _talk(Room room) {
    final me = room.localParticipant;
    final people = <Participant>[me, ...room.remoteParticipants.values];
    final split = splitStage(people, (p) => p.metadata);
    final mic = me.getPublication(TrackSource.microphone);
    final raised = {for (final h in _hands) h.identity};

    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        Text('You are ${_role == Role.host ? 'the host' : 'a ${_role.name}'}.'),
        if (_invite != null)
          Card(
            child: ListTile(
              title: const Text('The host invites you to the stage.'),
              trailing: FilledButton(onPressed: () => _connect(invite: _invite), child: const Text('Join the stage')),
            ),
          ),
        Wrap(
          spacing: 8,
          children: [
            if (mic != null)
              OutlinedButton(
                onPressed: () => me.setMuted(mic, !mic.mutedByPublisher).catchError((Object e) {
                  setState(() => _status = 'The host muted your microphone. Only the host can unmute it.');
                }),
                child: Text(mic.mutedByPublisher ? 'Unmute' : 'Mute'),
              ),
            if (_role == Role.listener)
              OutlinedButton(
                onPressed: () async {
                  await widget.api.setHand(widget.talkId, widget.session, !_handUp);
                  setState(() => _handUp = !_handUp);
                },
                child: Text(_handUp ? 'Lower hand' : 'Raise hand'),
              ),
            FilledButton.tonal(onPressed: () => Navigator.of(context).pop(), child: const Text('Leave')),
          ],
        ),
        if (mic?.mutedByServer ?? false) const Text('The host muted your microphone.'),
        if (_status.isNotEmpty) Text(_status),
        const Divider(),
        Text('On the stage', style: Theme.of(context).textTheme.titleMedium),
        for (final p in split.stage)
          ListTile(
            leading: Icon((p.getPublication(TrackSource.microphone)?.muted ?? true) ? Icons.mic_off : Icons.mic),
            title: Text(p.isLocal ? 'You' : (p.name ?? p.identity)),
            trailing: _isHost && !p.isLocal
                ? Wrap(spacing: 4, children: [
                    TextButton(
                      onPressed: () => _hostAction('mute', p.identity,
                          muted: !(p.getPublication(TrackSource.microphone)?.muted ?? false)),
                      child: Text((p.getPublication(TrackSource.microphone)?.muted ?? false) ? 'Unmute' : 'Mute'),
                    ),
                    TextButton(onPressed: () => _hostAction('audience', p.identity), child: const Text('To audience')),
                  ])
                : null,
          ),
        Text('In the audience (${split.audience.length})', style: Theme.of(context).textTheme.titleMedium),
        for (final p in split.audience)
          ListTile(
            leading: Icon(raised.contains(p.identity) ? Icons.back_hand : Icons.person_outline),
            title: Text(p.isLocal ? 'You' : (p.name ?? p.identity)),
            trailing: _isHost && !p.isLocal
                ? Wrap(spacing: 4, children: [
                    TextButton(onPressed: () => _hostAction('invite', p.identity), child: const Text('Invite')),
                    TextButton(onPressed: () => _hostAction('remove', p.identity, ban: false), child: const Text('Remove')),
                    TextButton(onPressed: () => _hostAction('remove', p.identity, ban: true), child: const Text('Ban')),
                  ])
                : null,
          ),
      ],
    );
  }
}
