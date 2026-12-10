// The talent's and the staff's screen: the room for the whole event, the fan
// on their turn with the countdown, the queue, and the controls.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'api.dart';
import 'models.dart';
import 'widgets.dart';

class TalentPage extends StatefulWidget {
  const TalentPage({super.key});

  @override
  State<TalentPage> createState() => _TalentPageState();
}

class _TalentPageState extends State<TalentPage> {
  final _api = MeetApi(defaultServer());
  final _clock = ServerClock();
  final _passcode = TextEditingController();
  Timer? _poll;
  HostState? _state;
  Room? _room;
  String _status = '';

  Future<void> _signIn() async {
    try {
      await _api.signIn(_passcode.text);
    } on ApiException catch (e) {
      setState(() => _status = e.message);
      return;
    }
    await _start();
  }

  /// The talent joins once and stays for the whole event; the camera and the
  /// microphone are published once.
  Future<void> _start() async {
    Room? room;
    try {
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      room = await Room.connect(await _api.talentToken(), options: ConnectOptions(getToken: _api.talentToken));
      room.events.listen((e) {
        if (e is Disconnected) setState(() => _room = null);
      });
      setState(() {
        _room = room;
        _status = 'Event started.';
      });
    } catch (e) {
      setState(() => _status = 'Could not join: ${describe(e)}');
      return;
    }
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 2), (_) => _refresh());
    try {
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Camera or microphone: ${describe(e)}');
    }
  }

  /// The state of the event. Like the fans' polls, it moves the event on.
  Future<void> _refresh() async {
    try {
      final s = await _api.state();
      _clock.sync(s.now);
      setState(() => _state = s);
    } on ApiException catch (e) {
      setState(() => _status = e.message);
    }
  }

  Future<void> _control(String action) async {
    try {
      await _api.control(action);
      await _refresh();
    } on ApiException catch (e) {
      setState(() => _status = e.message);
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
    return Scaffold(
      appBar: AppBar(
        title: const Text('Talent'),
        actions: [
          if (room != null)
            TextButton(
              onPressed: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => TicketsPage(api: _api))),
              child: const Text('Tickets'),
            ),
        ],
      ),
      body: SafeArea(
        child: room == null
            ? ListView(
                padding: const EdgeInsets.all(24),
                children: [
                  TextField(controller: _passcode, decoration: const InputDecoration(labelText: 'Passcode'), obscureText: true),
                  FilledButton(onPressed: _signIn, child: const Text('Start the event')),
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_status)),
                ],
              )
            : ListenableBuilder(listenable: room, builder: (context, _) => _console(room)),
      ),
    );
  }

  Widget _console(Room room) {
    final s = _state;
    final fan = s?.current;
    final remote = fan == null ? null : room.remoteParticipants[fan.identity];
    return Column(
      children: [
        Expanded(
          child: Row(
            children: [
              Expanded(child: VideoTile(label: 'You', publication: room.localParticipant.getPublication(TrackSource.camera))),
              Expanded(
                child: VideoTile(
                  label: fan == null ? 'Nobody yet' : fan.name,
                  publication: remote?.getPublication(TrackSource.camera),
                ),
              ),
            ],
          ),
        ),
        if (fan != null)
          fan.status == 'live'
              ? Countdown(clock: _clock, endsAt: fan.endsAt)
              : Text('${fan.name} is called and joining...'),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton(
              onPressed: s == null ? null : () => _control(s.paused ? 'resume' : 'pause'),
              child: Text(s?.paused ?? false ? 'Resume the queue' : 'Pause the queue'),
            ),
            OutlinedButton(onPressed: fan == null ? null : () => _control('end'), child: const Text('End this turn now')),
          ],
        ),
        SizedBox(
          height: 120,
          child: ListView(
            children: [
              ListTile(dense: true, title: Text('In the queue: ${s?.queued.length ?? 0}')),
              for (final q in s?.queued ?? const <Fan>[]) ListTile(dense: true, title: Text(q.name)),
            ],
          ),
        ),
        if (_status.isNotEmpty) Text(_status),
      ],
    );
  }
}

/// Stands in for your checkout: issue tickets and hand out their codes.
class TicketsPage extends StatefulWidget {
  const TicketsPage({super.key, required this.api});
  final MeetApi api;

  @override
  State<TicketsPage> createState() => _TicketsPageState();
}

class _TicketsPageState extends State<TicketsPage> {
  final _count = TextEditingController(text: '2');
  final _seconds = TextEditingController(text: '60');
  List<Ticket> _tickets = const [];
  String _status = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final t = await widget.api.tickets();
      setState(() => _tickets = t);
    } on ApiException catch (e) {
      setState(() => _status = e.message);
    }
  }

  Future<void> _issue() async {
    try {
      await widget.api.issue(int.tryParse(_count.text) ?? 0, int.tryParse(_seconds.text) ?? 0);
      setState(() => _status = '');
      await _load();
    } on ApiException catch (e) {
      setState(() => _status = e.message);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Tickets')),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Row(
              children: [
                Expanded(child: TextField(controller: _count, decoration: const InputDecoration(labelText: 'How many'), keyboardType: TextInputType.number)),
                const SizedBox(width: 8),
                Expanded(child: TextField(controller: _seconds, decoration: const InputDecoration(labelText: 'Seconds each'), keyboardType: TextInputType.number)),
                const SizedBox(width: 8),
                FilledButton(onPressed: _issue, child: const Text('Issue')),
              ],
            ),
            if (_status.isNotEmpty) Text(_status),
            for (final t in _tickets)
              ListTile(
                title: SelectableText(t.code),
                subtitle: Text('${t.status}${t.name.isEmpty ? '' : ' · ${t.name}'} · ${t.turnSeconds} s'),
                trailing: IconButton(
                  icon: const Icon(Icons.copy),
                  tooltip: 'Copy the code',
                  onPressed: () => Clipboard.setData(ClipboardData(text: t.code)),
                ),
              ),
          ],
        ),
      );
}
