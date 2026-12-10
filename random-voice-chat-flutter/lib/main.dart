// Anonymous random voice chat in Flutter: tap Talk, be paired with a
// stranger, and hear each other under random nicknames. Next moves on, and
// Report removes the stranger. The server in server/ pairs people and signs
// voice-only tokens.
import 'package:material_ui/material_ui.dart';

import 'voice_page.dart';

void main() => runApp(MaterialApp(
      title: 'Random voice',
      theme: ThemeData(colorSchemeSeed: Colors.indigo),
      home: const RulesPage(),
    ));

/// A placeholder for your terms and your age check.
class RulesPage extends StatefulWidget {
  const RulesPage({super.key});

  @override
  State<RulesPage> createState() => _RulesPageState();
}

class _RulesPageState extends State<RulesPage> {
  bool _accepted = false;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Random voice')),
        body: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            const Text('Talk with a stranger, voice only. Be kind. Tap Report if someone is not.'),
            CheckboxListTile(
              value: _accepted,
              onChanged: (v) => setState(() => _accepted = v ?? false),
              title: const Text('I accept the rules'),
            ),
            FilledButton(
              onPressed: _accepted ? () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const VoicePage())) : null,
              child: const Text('Continue'),
            ),
          ],
        ),
      );
}
