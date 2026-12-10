import 'package:material_ui/material_ui.dart';

import 'talk_page.dart';
import 'talks_api.dart';

/// The live talks with a name to listen with, and for the host the passcode
/// and the topic of a new talk.
class HomePage extends StatefulWidget {
  const HomePage({super.key, required this.api});
  final TalksApi api;

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _name = TextEditingController();
  final _passcode = TextEditingController();
  final _topic = TextEditingController();
  List<LiveTalk> _talks = [];
  String _status = '';

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _run(Future<void> Function() action) async {
    try {
      setState(() => _status = '');
      await action();
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _refresh() => _run(() async {
        final talks = await widget.api.liveTalks();
        if (mounted) setState(() => _talks = talks);
      });

  Future<void> _listen(LiveTalk talk) => _run(() async {
        final session = await widget.api.listen(talk.id, _name.text);
        if (!mounted) return;
        await Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => TalkPage(api: widget.api, talkId: talk.id, session: session),
        ));
        await _refresh();
      });

  Future<void> _start() => _run(() async {
        final host = await widget.api.hostSignIn(_passcode.text);
        final id = await widget.api.newTalk(host);
        final topic = _topic.text.trim().isEmpty ? 'Untitled talk' : _topic.text.trim();
        if (!mounted) return;
        await Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => TalkPage(api: widget.api, talkId: id, session: host, topic: topic),
        ));
        await _refresh();
      });

  @override
  void dispose() {
    _name.dispose();
    _passcode.dispose();
    _topic.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Audio rooms'), actions: [IconButton(onPressed: _refresh, icon: const Icon(Icons.refresh))]),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextField(key: const Key('name'), controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
              const SizedBox(height: 8),
              if (_talks.isEmpty) const Text('No live talks right now.'),
              for (final t in _talks)
                Card(
                  child: ListTile(
                    title: Text(t.topic),
                    subtitle: Text('On the stage: ${t.speakers.join(', ')} · ${t.listeners} listening'),
                    trailing: FilledButton(onPressed: () => _listen(t), child: const Text('Listen')),
                  ),
                ),
              const Divider(height: 40),
              TextField(controller: _topic, decoration: const InputDecoration(labelText: 'Topic of a new talk')),
              TextField(
                controller: _passcode,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Host passcode'),
              ),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: _start, child: const Text('Start a talk')),
              const SizedBox(height: 12),
              Text(_status),
            ],
          ),
        ),
      );
}
