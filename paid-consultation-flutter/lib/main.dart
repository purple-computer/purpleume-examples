// Paid one-to-one video consultations in Flutter. The consultant publishes
// slots; a client books one and pays with Stripe Checkout in the browser;
// the server marks it paid from Stripe's webhook and gives both a token for
// the booking's room during its time.
import 'package:material_ui/material_ui.dart';

import 'config.dart';
import 'consult_api.dart';
import 'home_page.dart';

void main() => runApp(MaterialApp(
      title: 'Consultation',
      theme: ThemeData(colorSchemeSeed: Colors.blueGrey),
      home: HomePage(api: ConsultApi(serverUrl())),
    ));
