// An online fitness class in Flutter: the instructor large on the stage, the
// members in a grid, and class control (mute everyone, remove someone, end
// the class) through the class server in server/.
import 'package:material_ui/material_ui.dart';

import 'class_api.dart';
import 'class_page.dart';

void main() => runApp(const MaterialApp(title: 'Fitness class', home: JoinPage()));

/// Your name, the class and the passcode. The instructor's passcode makes you
/// the instructor; the members' passcode a member.
class JoinPage extends StatefulWidget {
  const JoinPage({super.key});

  @override
  State<JoinPage> createState() => _JoinPageState();
}

class _JoinPageState extends State<JoinPage> {
  final _name = TextEditingController();
  final _class = TextEditingController(text: 'morning-hiit');
  final _passcode = TextEditingController();
  String _error = '';
  bool _busy = false;

  Future<void> _join() async {
    setState(() {
      _busy = true;
      _error = '';
    });
    final api = ClassApi(serverUrl());
    try {
      await api.join(className: _class.text.trim(), name: _name.text, passcode: _passcode.text);
    } on ClassApiException catch (e) {
      setState(() {
        _busy = false;
        _error = e.message;
      });
      return;
    }
    if (!mounted) return;
    setState(() => _busy = false);
    final message = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => ClassPage(api: api, className: _class.text.trim())),
    );
    if (message != null) setState(() => _error = message);
  }

  @override
  void dispose() {
    _name.dispose();
    _class.dispose();
    _passcode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Fitness class')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
              TextField(controller: _class, decoration: const InputDecoration(labelText: 'Class')),
              TextField(
                controller: _passcode,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Passcode'),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _join, child: const Text('Join the class')),
              const SizedBox(height: 12),
              Text(_error),
            ],
          ),
        ),
      );
}
