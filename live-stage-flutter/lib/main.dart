// A live stream with guests on stage, in Flutter. Viewers watch with a
// view-only token and raise a hand; the host brings them on stage, where the
// app asks for the camera and joins again with a token that can publish.
// The server in server/ keeps the stage and mints every token.
import 'package:material_ui/material_ui.dart';

import 'host_page.dart';
import 'stage_api.dart';
import 'watch_page.dart';

void main() => runApp(const MaterialApp(title: 'Live stage', home: HomePage()));

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _name = TextEditingController();
  final _passcode = TextEditingController();
  String _error = '';

  Future<void> _host() async {
    final server = StageServer(serverUrl());
    try {
      await server.hostSignIn(_passcode.text);
    } on ServerException catch (e) {
      return setState(() => _error = e.message);
    }
    if (!mounted) return;
    setState(() => _error = '');
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => HostPage(server: server)));
  }

  void _watch() {
    final name = _name.text.trim();
    if (name.isEmpty) return setState(() => _error = 'Enter your name.');
    setState(() => _error = '');
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => WatchPage(server: StageServer(serverUrl()), name: name)));
  }

  @override
  void dispose() {
    _name.dispose();
    _passcode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Live stage')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
              const SizedBox(height: 8),
              FilledButton(onPressed: _watch, child: const Text('Watch')),
              const Divider(height: 48),
              TextField(
                controller: _passcode,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Host passcode'),
              ),
              const SizedBox(height: 8),
              OutlinedButton(onPressed: _host, child: const Text('Host the stream')),
              const SizedBox(height: 12),
              Text(_error),
            ],
          ),
        ),
      );
}
