// Decisions of the viewer's screen that do not need a room: when to join
// again, who is on the stage and in which order. The tests run them as they
// are.
import 'stage_api.dart';

/// How the app is connected now.
enum Mode { watching, onStage }

/// True when the app must leave and join again with a new token. A token's
/// grants are fixed for the connection it opens: going on stage or back to
/// the audience is a new connection.
bool mustRejoin(Mode connectedAs, ViewerState server) =>
    (server == ViewerState.stage) != (connectedAs == Mode.onStage);

/// The host's identity, as the server sets it (server/lib/app.ts).
const hostIdentity = 'host';

/// Someone on the stage, as the screen lays it out.
class OnStage {
  const OnStage(this.identity, this.name, {this.isLocal = false});
  final String identity;
  final String name;
  final bool isLocal;
}

/// The host first, then the guests by name.
List<OnStage> stageOrder(Iterable<OnStage> people) {
  final list = people.toList();
  list.sort((a, b) {
    if ((a.identity == hostIdentity) != (b.identity == hostIdentity)) return a.identity == hostIdentity ? -1 : 1;
    return a.name.toLowerCase().compareTo(b.name.toLowerCase());
  });
  return list;
}

/// The words next to the Raise hand button.
String handLabel(ViewerState state) => switch (state) {
      ViewerState.audience => 'Raise hand',
      ViewerState.raised => 'Lower hand',
      ViewerState.stage => 'Leave the stage',
    };
