import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'clinic_api.dart';
import 'visit_call.dart';
import 'waiting.dart';

/// The clinician: sign in, create a visit and send its id to the patient,
/// see who is waiting and since when, Admit, Join and End visit.
class ClinicianPage extends StatefulWidget {
  const ClinicianPage({super.key, required this.api});
  final ClinicApi api;

  @override
  State<ClinicianPage> createState() => _ClinicianPageState();
}

class _ClinicianPageState extends State<ClinicianPage> {
  final _passcode = TextEditingController();
  String? _session;
  List<Visit> _visits = [];
  Timer? _timer;
  String _status = '';

  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _signIn() => _run(() async {
        final session = await widget.api.signIn(_passcode.text);
        setState(() {
          _session = session;
          _status = '';
        });
        await _refresh();
        _timer = Timer.periodic(pollEvery, (_) => _refresh());
      });

  Future<void> _refresh() => _run(() async {
        final visits = await widget.api.visits(_session!);
        if (mounted) setState(() => _visits = visits);
      });

  Future<void> _newVisit() => _run(() async {
        final visit = await widget.api.newVisit(_session!);
        await Clipboard.setData(ClipboardData(text: visit.id));
        setState(() => _status = 'New visit ${visit.id}, copied. Send it to the patient.');
        await _refresh();
      });

  Future<void> _join(Visit v) async {
    final session = _session!;
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (context) => VisitCall(
        title: v.name ?? 'Visit',
        getToken: () => widget.api.clinicianToken(session, v.id),
        onEndVisit: () async {
          await widget.api.end(session, v.id);
          if (context.mounted) Navigator.of(context).pop();
        },
      ),
    ));
    await _refresh();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _passcode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final session = _session;
    return Scaffold(
      appBar: AppBar(title: const Text('Clinic')),
      floatingActionButton: session == null
          ? null
          : FloatingActionButton.extended(onPressed: _newVisit, label: const Text('New visit'), icon: const Icon(Icons.add)),
      body: SafeArea(
        child: session == null
            ? ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  TextField(
                    controller: _passcode,
                    obscureText: true,
                    decoration: const InputDecoration(labelText: 'Clinician passcode'),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: _signIn, child: const Text('Sign in')),
                  Text(_status),
                ],
              )
            : ListView(
                children: [
                  if (_status.isNotEmpty) Padding(padding: const EdgeInsets.all(12), child: SelectableText(_status)),
                  for (final v in _visits)
                    ListTile(
                      title: SelectableText(v.name ?? v.id),
                      subtitle: Text(switch (v.status) {
                        VisitStatus.open => 'Nobody yet',
                        VisitStatus.waiting =>
                          'Waiting ${waitedFor(DateTime.now().difference(v.waitingSince ?? DateTime.now()))}',
                        VisitStatus.admitted => 'Admitted',
                        VisitStatus.ended => 'Ended',
                      }),
                      trailing: Wrap(
                        spacing: 4,
                        children: [
                          if (v.status == VisitStatus.waiting)
                            FilledButton(
                              onPressed: () => _run(() async {
                                await widget.api.admit(session, v.id);
                                await _refresh();
                              }),
                              child: const Text('Admit'),
                            ),
                          if (v.status != VisitStatus.ended)
                            OutlinedButton(onPressed: () => _join(v), child: const Text('Join')),
                        ],
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}
