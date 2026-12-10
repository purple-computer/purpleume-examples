// Video calls between matches in a Flutter dating app: ringing, Accept and
// Decline, the call screen with Hang up and Report. The server in server/
// decides who may call whom and mints the tokens; purpleUMe checks every
// video and blurs or hides what it flags.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';

import 'call_screen.dart';
import 'dating_api.dart';
import 'screens.dart';

void main() => runApp(const MaterialApp(title: 'Dating call', home: SignInPage()));

/// A stand-in for your sign-in: be Alex or Sam (see server/lib/users.ts).
class SignInPage extends StatefulWidget {
  const SignInPage({super.key});

  @override
  State<SignInPage> createState() => _SignInPageState();
}

class _SignInPageState extends State<SignInPage> {
  String _error = '';

  Future<void> _signIn(String id) async {
    final server = DatingServer(serverUrl());
    try {
      final (me, matches) = await server.signIn(id);
      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute(builder: (_) => PhonePage(server: server, me: me, matches: matches)),
      );
    } on ServerException catch (e) {
      setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Dating call')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text('Sign in as one person here, and as the other on a second device.'),
              const SizedBox(height: 12),
              FilledButton(onPressed: () => _signIn('alex'), child: const Text('Sign in as Alex')),
              FilledButton(onPressed: () => _signIn('sam'), child: const Text('Sign in as Sam')),
              Text(_error),
            ],
          ),
        ),
      );
}

/// Your matches, and the call screens. The app asks the server about calls
/// once a second while this page is open: that is how a call rings here, and
/// how the server knows you are still there. In your app, a push
/// notification (FCM, APNs) from your backend can wake the phone for the
/// ringing instead; the server stays the only place a call's state changes.
class PhonePage extends StatefulWidget {
  const PhonePage({super.key, required this.server, required this.me, required this.matches});
  final DatingServer server;
  final User me;
  final List<User> matches;

  @override
  State<PhonePage> createState() => _PhonePageState();
}

class _PhonePageState extends State<PhonePage> {
  Timer? _timer;
  CallView? _call;
  String _note = '';

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _poll());
    _poll();
  }

  Future<void> _poll() async {
    try {
      _show(await widget.server.poll());
    } on ServerException catch (e) {
      if (mounted) setState(() => _note = e.message);
    }
  }

  /// Shows the call as the server has it now. When a call has just ended,
  /// says why once.
  void _show(CallView? call) {
    if (!mounted) return;
    final before = _call;
    setState(() {
      if (call != null && call.state == 'ended' && before != null && before.id == call.id && before.state != 'ended') {
        _note = endedMessage(call) ?? '';
      }
      _call = call;
    });
  }

  Future<void> _act(Future<CallView?> Function() action) async {
    try {
      _show(await action());
    } on ServerException catch (e) {
      setState(() => _note = e.message);
    }
  }

  Future<void> _ring(User peer) async {
    // Ask for the camera and the microphone before the call starts, so the
    // call screen can publish at once. The SDK never asks by itself; iOS asks
    // the first time the camera starts.
    if (defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    try {
      _show(await widget.server.call(peer.id));
      setState(() => _note = '');
    } on ServerException catch (e) {
      setState(() => _note = callError(e.message, peer.name));
    }
  }

  Future<void> _accept(CallView call) async {
    if (defaultTargetPlatform == TargetPlatform.android) {
      await [Permission.camera, Permission.microphone].request();
    }
    await _act(() => widget.server.accept(call.id));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final call = _call;
    final body = switch (screenFor(call)) {
      Screen.matches => ListView(
          children: [
            for (final m in widget.matches)
              ListTile(
                title: Text(m.name),
                trailing: FilledButton(onPressed: () => _ring(m), child: const Text('Video call')),
              ),
          ],
        ),
      Screen.incoming => _Ringing(
          title: '${call!.peer.name} is calling',
          actions: [
            FilledButton(onPressed: () => _accept(call), child: const Text('Accept')),
            OutlinedButton(onPressed: () => _act(() => widget.server.end(call.id)), child: const Text('Decline')),
          ],
        ),
      Screen.outgoing => _Ringing(
          title: 'Calling ${call!.peer.name}...',
          actions: [OutlinedButton(onPressed: () => _act(() => widget.server.end(call.id)), child: const Text('Cancel'))],
        ),
      Screen.inCall => CallScreen(
          // A new call is a new screen: it joins when shown and leaves when gone.
          key: ValueKey(call!.id),
          server: widget.server,
          call: call,
          onHangUp: () => _act(() => widget.server.end(call.id)),
          onReport: () async {
            await widget.server.report(call.id);
            await _poll();
          },
        ),
    };
    return Scaffold(
      appBar: AppBar(title: Text('Signed in as ${widget.me.name}')),
      body: SafeArea(
        child: Column(children: [
          if (_note.isNotEmpty) Padding(padding: const EdgeInsets.all(8), child: Text(_note)),
          Expanded(child: body),
        ]),
      ),
    );
  }
}

class _Ringing extends StatelessWidget {
  const _Ringing({required this.title, required this.actions});
  final String title;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) => Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(title, style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 24),
          Wrap(spacing: 12, children: actions),
        ]),
      );
}
