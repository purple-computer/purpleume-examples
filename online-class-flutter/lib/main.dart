// An online class in Flutter: the teacher starts a class and gives the
// students a code; students watch, raise a hand, and speak on camera when the
// teacher allows it. The server in server/ keeps the classes, the hands and
// who may speak, and mints every token.
import 'package:material_ui/material_ui.dart';

import 'class_api.dart';
import 'student_page.dart';
import 'teacher_page.dart';

void main() => runApp(const MaterialApp(title: 'Online class', home: HomePage()));

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  final _passcode = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();
  String _error = '';

  Future<void> _open(Future<void> Function(ClassServer) enter, Widget Function(ClassServer) page) async {
    final server = ClassServer(serverUrl());
    try {
      await enter(server);
    } on ServerException catch (e) {
      return setState(() => _error = e.message);
    }
    if (!mounted) return;
    setState(() => _error = '');
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => page(server)));
  }

  @override
  void dispose() {
    _passcode.dispose();
    _code.dispose();
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Online class')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Text('Join a class', style: Theme.of(context).textTheme.titleMedium),
              TextField(controller: _code, decoration: const InputDecoration(labelText: 'Class code')),
              TextField(controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
              const SizedBox(height: 8),
              FilledButton(
                onPressed: () => _open((s) => s.join(_code.text, _name.text), (s) => StudentPage(server: s)),
                child: const Text('Join'),
              ),
              const Divider(height: 48),
              Text('Teach a class', style: Theme.of(context).textTheme.titleMedium),
              TextField(
                controller: _passcode,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Teacher passcode'),
              ),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () => _open((s) => s.startClass(_passcode.text), (s) => TeacherPage(server: s)),
                child: const Text('Start a class'),
              ),
              const SizedBox(height: 12),
              Text(_error),
            ],
          ),
        ),
      );
}
