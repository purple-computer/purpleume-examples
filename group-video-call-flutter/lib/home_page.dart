import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'call_page.dart';
import 'meeting_api.dart';

/// The meeting id and your name, and for the host the passcode that creates a
/// new meeting id.
class HomePage extends StatefulWidget {
  const HomePage({super.key, required this.api});
  final MeetingApi api;

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _meeting = TextEditingController();
  final _name = TextEditingController();
  final _passcode = TextEditingController();
  String _status = '';
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _status = '';
    });
    try {
      await action();
    } catch (e) {
      setState(() => _status = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _create() => _run(() async {
        final id = await widget.api.createMeeting(_passcode.text);
        _meeting.text = id;
        await Clipboard.setData(ClipboardData(text: id));
        setState(() => _status = 'New meeting $id, copied. Send it to the people you meet.');
      });

  Future<void> _join() => _run(() async {
        final me = await widget.api.join(_meeting.text, _name.text);
        if (!mounted) return;
        await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => CallPage(api: widget.api, me: me)));
      });

  @override
  void dispose() {
    _meeting.dispose();
    _name.dispose();
    _passcode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Meeting')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextField(
                key: const Key('meeting'),
                controller: _meeting,
                decoration: const InputDecoration(labelText: 'Meeting id'),
                autocorrect: false,
              ),
              TextField(
                key: const Key('name'),
                controller: _name,
                decoration: const InputDecoration(labelText: 'Your name'),
              ),
              const SizedBox(height: 12),
              FilledButton(key: const Key('join'), onPressed: _busy ? null : _join, child: const Text('Join')),
              const Divider(height: 40),
              TextField(
                controller: _passcode,
                decoration: const InputDecoration(labelText: 'Host passcode'),
                obscureText: true,
              ),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: _busy ? null : _create, child: const Text('New meeting')),
              const SizedBox(height: 16),
              SelectableText(_status),
            ],
          ),
        ),
      );
}
