// A meet-and-greet in Flutter: a talent stays in one room, fans with a ticket
// wait in a queue and talk with the talent one at a time, for the length of
// their ticket. The server in server/ keeps the queue and the clock, signs
// the tokens, and removes each fan when their time is up.
import 'package:material_ui/material_ui.dart';

import 'fan_page.dart';
import 'talent_page.dart';

void main() => runApp(MaterialApp(
      title: 'Meet and greet',
      theme: ThemeData(colorSchemeSeed: Colors.indigo),
      home: const HomePage(),
    ));

class HomePage extends StatelessWidget {
  const HomePage({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Meet and greet')),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              FilledButton(
                onPressed: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const FanPage())),
                child: const Text('I have a ticket'),
              ),
              const SizedBox(height: 16),
              OutlinedButton(
                onPressed: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const TalentPage())),
                child: const Text('Talent and staff'),
              ),
            ],
          ),
        ),
      );
}
