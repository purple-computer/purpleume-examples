// Pay-per-minute video readings in Flutter. A client puts a hold on their
// card with Stripe Checkout; the server counts the minutes the two were in
// the call together from purpleUMe's webhooks and charges only those.
import 'package:material_ui/material_ui.dart';

import 'config.dart';
import 'home_page.dart';
import 'readings_api.dart';

void main() => runApp(MaterialApp(
      title: 'Readings',
      theme: ThemeData(colorSchemeSeed: Colors.purple),
      home: HomePage(api: ReadingsApi(serverUrl())),
    ));
