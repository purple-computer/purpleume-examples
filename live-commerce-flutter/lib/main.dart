// Live shopping in Flutter. The host streams from the phone with the
// purpleUMe Flutter SDK; viewers watch, comment, and buy the product on
// screen. The server in server/ signs the tokens and keeps the card, the
// comments and the stock.
import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'show_page.dart';

void main() => runApp(MaterialApp(
      title: 'Live shop',
      theme: ThemeData(colorSchemeSeed: Colors.indigo),
      home: const JoinPage(),
    ));

/// Your name, and the host passcode if you host the show.
class JoinPage extends StatefulWidget {
  const JoinPage({super.key});

  @override
  State<JoinPage> createState() => _JoinPageState();
}

class _JoinPageState extends State<JoinPage> {
  final _name = TextEditingController();
  final _passcode = TextEditingController();
  String _error = '';
  bool _busy = false;

  Future<void> _join() async {
    setState(() {
      _busy = true;
      _error = '';
    });
    final api = ShowApi(defaultServer());
    try {
      await api.join(_name.text.trim(), passcode: _passcode.text);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ShowPage(api: api)));
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Live shop')),
        body: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name'), maxLength: 40),
            TextField(
              controller: _passcode,
              decoration: const InputDecoration(labelText: 'Host passcode (leave empty to watch)'),
              obscureText: true,
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: _busy ? null : _join, child: const Text('Join the show')),
            if (_error.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error)),
          ],
        ),
      );
}
