// The join form: your name, the room and the passcode of the token server.
// The call itself, with the connection quality, is in call_page.dart.
import 'package:material_ui/material_ui.dart';

import 'call_page.dart';
import 'token.dart';

// The room the form starts with. Build with --dart-define=ROOM=... to change it.
const defaultRoom = String.fromEnvironment('ROOM', defaultValue: 'quality-demo');

void main() => runApp(const MaterialApp(title: 'Connection quality', home: JoinPage()));

class JoinPage extends StatefulWidget {
  const JoinPage({super.key});

  @override
  State<JoinPage> createState() => _JoinPageState();
}

class _JoinPageState extends State<JoinPage> {
  final _name = TextEditingController(text: 'Flutter');
  final _room = TextEditingController(text: defaultRoom);
  final _passcode = TextEditingController();
  String _message = '';

  Future<void> _join() async {
    final tokens = TokenClient(
      baseUrl: tokenServerUrl(),
      passcode: _passcode.text,
      room: _room.text.trim().toLowerCase(),
      name: _name.text.trim(),
    );
    // The call page returns why the call ended.
    final ended = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => CallPage(tokens: tokens)),
    );
    if (mounted) setState(() => _message = ended ?? '');
  }

  @override
  void dispose() {
    _name.dispose();
    _room.dispose();
    _passcode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Connection quality')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextField(key: const Key('name'), controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
              TextField(key: const Key('room'), controller: _room, decoration: const InputDecoration(labelText: 'Room')),
              TextField(
                key: const Key('passcode'),
                controller: _passcode,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Passcode (CALL_PASSCODE of the token server)'),
              ),
              const SizedBox(height: 16),
              FilledButton(onPressed: _join, child: const Text('Join')),
              if (_message.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 16), child: Text(_message)),
            ],
          ),
        ),
      );
}
