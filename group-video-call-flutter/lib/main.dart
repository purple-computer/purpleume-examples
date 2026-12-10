// A group video meeting in Flutter: create a meeting id with the host
// passcode, share it, and everyone who enters it with a name joins the same
// grid.
import 'package:material_ui/material_ui.dart';

import 'config.dart';
import 'home_page.dart';
import 'meeting_api.dart';

void main() => runApp(
      MaterialApp(
        title: 'Meeting',
        theme: ThemeData(colorSchemeSeed: Colors.indigo),
        home: HomePage(api: MeetingApi(serverUrl())),
      ),
    );
