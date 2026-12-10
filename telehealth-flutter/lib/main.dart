// Online clinic visits in Flutter. The clinician creates a visit and sends
// its id to the patient; the patient checks the camera and microphone and
// waits; the clinician admits them; both meet in a two-person video call.
import 'package:material_ui/material_ui.dart';

import 'clinic_api.dart';
import 'clinician_page.dart';
import 'config.dart';
import 'patient_page.dart';

void main() {
  final api = ClinicApi(serverUrl());
  runApp(MaterialApp(
    title: 'Visit',
    theme: ThemeData(colorSchemeSeed: Colors.teal),
    home: Builder(
      builder: (context) => Scaffold(
        appBar: AppBar(title: const Text('Online visit')),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              FilledButton(
                key: const Key('patient'),
                onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => PatientPage(api: api))),
                child: const Text('I am a patient'),
              ),
              const SizedBox(height: 16),
              OutlinedButton(
                onPressed: () =>
                    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ClinicianPage(api: api))),
                child: const Text('I am a clinician'),
              ),
            ],
          ),
        ),
      ),
    ),
  ));
}
