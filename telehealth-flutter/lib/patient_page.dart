import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';

import 'clinic_api.dart';
import 'visit_call.dart';
import 'waiting.dart';

/// The patient: the visit id from the clinician and a name, a check of the
/// camera and microphone permissions, the waiting room, then the visit.
class PatientPage extends StatefulWidget {
  const PatientPage({super.key, required this.api});
  final ClinicApi api;

  @override
  State<PatientPage> createState() => _PatientPageState();
}

class _PatientPageState extends State<PatientPage> {
  final _visit = TextEditingController();
  final _name = TextEditingController();
  PatientSession? _me;
  Timer? _timer;
  DateTime? _waitingSince;
  bool _gaveUp = false;
  String _devices = '';
  String _status = '';

  @override
  void initState() {
    super.initState();
    _checkDevices();
  }

  /// The pre-visit check: the app may use the camera and the microphone.
  /// The SDK never asks by itself.
  Future<void> _checkDevices() async {
    final result = await [Permission.camera, Permission.microphone].request();
    final missing = result.entries.where((e) => !e.value.isGranted).map((e) => e.key == Permission.camera ? 'camera' : 'microphone');
    if (mounted) {
      setState(() => _devices = missing.isEmpty
          ? 'Camera and microphone: allowed.'
          : 'Allow the ${missing.join(' and ')} for this app in the system settings, then come back.');
    }
  }

  Future<void> _ready() async {
    final id = visitIdIn(_visit.text);
    if (id == null) return setState(() => _status = 'Paste the visit id your clinician sent you.');
    try {
      final me = await widget.api.checkIn(id, _name.text, before: _me);
      setState(() {
        _me = me;
        _status = 'In the waiting room. The clinician will let you in.';
      });
      _startWaiting();
    } catch (e) {
      setState(() => _status = '$e');
    }
  }

  void _startWaiting() {
    _timer?.cancel();
    _waitingSince = DateTime.now();
    _gaveUp = false;
    _timer = Timer.periodic(pollEvery, (_) => _poll());
  }

  Future<void> _poll() async {
    final me = _me;
    if (me == null) return;
    if (!keepPolling(DateTime.now().difference(_waitingSince!))) {
      _timer?.cancel();
      return setState(() => _gaveUp = true);
    }
    try {
      // purpleume:excerpt start
      // The waiting room is the app's own state on the clinic server. The
      // patient joins the room only after the clinician pressed Admit: until
      // then the token route answers 403 and the patient is not in the room.
      final status = await widget.api.status(me);
      if (status == VisitStatus.ended) {
        _timer?.cancel();
        return setState(() => _status = 'This visit has ended.');
      }
      if (status != VisitStatus.admitted || !mounted) return;
      _timer?.cancel();
      await Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => VisitCall(
          title: 'Your visit',
          // The same check again when the SDK reconnects.
          getToken: () => widget.api.patientToken(me),
        ),
      ));
      // purpleume:excerpt end
      if (mounted) setState(() => _status = 'You left the visit.');
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _visit.dispose();
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final waiting = _timer?.isActive ?? false;
    return Scaffold(
      appBar: AppBar(title: const Text('Patient')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(
              key: const Key('visit'),
              controller: _visit,
              enabled: !waiting,
              decoration: const InputDecoration(labelText: 'Visit id (from your clinician)'),
              autocorrect: false,
            ),
            TextField(
              key: const Key('name'),
              controller: _name,
              enabled: !waiting,
              decoration: const InputDecoration(labelText: 'Your name'),
            ),
            const SizedBox(height: 12),
            Text(_devices),
            const SizedBox(height: 12),
            if (!waiting && !_gaveUp)
              FilledButton(key: const Key('ready'), onPressed: _ready, child: const Text('I am ready')),
            if (waiting) const LinearProgressIndicator(),
            if (_gaveUp)
              FilledButton(onPressed: _startWaiting, child: const Text('Keep waiting')),
            const SizedBox(height: 12),
            Text(_status),
          ],
        ),
      ),
    );
  }
}
