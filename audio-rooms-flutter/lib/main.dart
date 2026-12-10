// Live audio rooms in Flutter. A host starts a talk and speaks, listeners
// join with a token that only receives, raise a hand, and the host invites
// them to the stage, where they speak with a new token.
import 'package:material_ui/material_ui.dart';

import 'config.dart';
import 'home_page.dart';
import 'talks_api.dart';

void main() => runApp(MaterialApp(
      title: 'Audio rooms',
      theme: ThemeData(colorSchemeSeed: Colors.deepOrange),
      home: HomePage(api: TalksApi(serverUrl())),
    ));
