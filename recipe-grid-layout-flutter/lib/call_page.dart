// The call as a grid that fits one person or many: LayoutBuilder picks the
// column count that makes the tiles largest, tiles keep their order, people
// without video show initials, and large rooms are split into pages whose
// hidden cameras are not received at all.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'layout.dart';
import 'token.dart';

/// Tiles per page. Build with --dart-define=PER_PAGE=4 to see the pages with
/// a few people.
const perPage = int.fromEnvironment('PER_PAGE', defaultValue: 9);

/// The grid's own state: the page, the tile order, and which cameras it wants
/// received. The room is a ChangeNotifier too; the grid listens to both.
class GridController extends ChangeNotifier {
  GridController(this.room);
  final Room room;
  final _order = TileOrder();
  int _page = 0;

  int get page => _page;

  /// Identities in tile order, you first.
  List<String> get tiles => _order.order(room.localParticipant.identity, room.remoteParticipants.keys);

  int get pages => pageCount(tiles.length, perPage);

  void setPage(int p) {
    _page = p.clamp(0, pages - 1);
    notifyListeners();
    applySubscriptions();
  }

  // purpleume:excerpt start
  /// Receive the cameras on the current page only; their audio is always
  /// received. Called after every change of who is there or of the page.
  Future<void> applySubscriptions() async {
    final visible = pageOf(tiles, _page, perPage).toSet();
    final cameras = <String, RemoteTrackPublication>{
      for (final p in room.remoteParticipants.values) p.identity: ?p.getPublication(TrackSource.camera),
    };
    final plan = subscriptionPlan(
      {for (final e in cameras.entries) if (e.value.subscribed) e.key},
      visible.intersection(cameras.keys.toSet()),
    );
    try {
      for (final id in plan.unsubscribe) {
        await cameras[id]!.unsubscribe();
      }
      for (final id in plan.subscribe) {
        await cameras[id]!.subscribe();
      }
    } on PurpleumeException catch (e) {
      debugPrint('[grid-layout] subscription: ${e.code.value}');
    }
  }

  /// Ask for the simulcast layer that fits the tile: small tiles get a low
  /// layer, a single large tile the full picture.
  Future<void> fitQuality(double tileWidth) async {
    final want = qualityForWidth(tileWidth);
    for (final p in room.remoteParticipants.values) {
      final pub = p.getPublication(TrackSource.camera);
      if (pub != null && pub.subscribed && pub.quality != want) {
        await pub.setQuality(want).catchError((Object _) {});
      }
    }
  }
  // purpleume:excerpt end
}

class CallPage extends StatefulWidget {
  const CallPage({super.key, required this.tokens});
  final TokenClient tokens;

  @override
  State<CallPage> createState() => _CallPageState();
}

class _CallPageState extends State<CallPage> {
  Room? _room;
  GridController? _grid;
  StreamSubscription<RoomEvent>? _sub;
  String _status = 'Connecting...';

  @override
  void initState() {
    super.initState();
    _join();
  }

  Future<void> _join() async {
    Room? room;
    try {
      if (defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      room = await Room.connect(await widget.tokens.fetch(), options: ConnectOptions(getToken: widget.tokens.fetch));
    } catch (e) {
      _leave(_describe(e));
      return;
    }
    if (!mounted) {
      await room.disconnect();
      return;
    }
    final grid = GridController(room);
    _sub = room.events.listen((e) {
      switch (e) {
        case ParticipantJoined() || ParticipantLeft() || TrackPublished() || Reconnected():
          grid.applySubscriptions();
        case TrackSubscribed(:final participant, :final track):
          debugPrint('[grid-layout] subscribed ${participant.identity} ${track.source.value}');
        case Disconnected(:final reason):
          _leave('The call ended: ${reason.value}');
        default:
          break;
      }
    });
    setState(() {
      _room = room;
      _grid = grid;
      _status = 'In ${room!.name}';
    });
    grid.applySubscriptions();
    for (final publish in [room.localParticipant.publishCamera, room.localParticipant.publishMicrophone]) {
      try {
        await publish();
      } catch (e) {
        setState(() => _status = _describe(e));
      }
    }
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _leave(String message) {
    if (mounted) Navigator.of(context).pop(message);
  }

  @override
  void dispose() {
    _sub?.cancel();
    _room?.disconnect();
    _grid?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    final grid = _grid;
    return Scaffold(
      appBar: AppBar(title: Text(room?.name ?? 'Connecting...')),
      body: SafeArea(
        child: room == null || grid == null
            ? const Center(child: CircularProgressIndicator())
            : Column(
                children: [
                  Expanded(child: _Grid(grid: grid)),
                  ListenableBuilder(
                    listenable: Listenable.merge([room, grid]),
                    builder: (context, _) => Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        if (grid.pages > 1) ...[
                          IconButton(onPressed: () => grid.setPage(grid.page - 1), icon: const Icon(Icons.chevron_left)),
                          Text('Page ${grid.page + 1} of ${grid.pages}'),
                          IconButton(onPressed: () => grid.setPage(grid.page + 1), icon: const Icon(Icons.chevron_right)),
                        ],
                        FilledButton(onPressed: () => room.disconnect(), child: const Text('Leave')),
                      ],
                    ),
                  ),
                  Padding(padding: const EdgeInsets.all(8), child: Text(_status)),
                ],
              ),
      ),
    );
  }
}

class _Grid extends StatelessWidget {
  const _Grid({required this.grid});
  final GridController grid;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, box) => ListenableBuilder(
          listenable: Listenable.merge([grid.room, grid]),
          builder: (context, _) {
            final room = grid.room;
            final ids = pageOf(grid.tiles, grid.page, perPage);
            final fit = bestGrid(ids.length, box.maxWidth, box.maxHeight);
            grid.fitQuality(fit.tileWidth);
            return Center(
              child: SizedBox(
                width: fit.columns * fit.tileWidth + 4 * (fit.columns - 1),
                child: GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: ids.length,
                  gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: fit.columns,
                    childAspectRatio: 16 / 9,
                    mainAxisSpacing: 4,
                    crossAxisSpacing: 4,
                  ),
                  itemBuilder: (context, i) {
                    final Participant p =
                        ids[i] == room.localParticipant.identity ? room.localParticipant : room.remoteParticipants[ids[i]]!;
                    return _Tile(key: ValueKey(p.identity), participant: p);
                  },
                ),
              ),
            );
          },
        ),
      );
}

/// Video when there is some to show; initials while there is none, while the
/// camera is muted, and while the server holds the track back for bandwidth.
class _Tile extends StatelessWidget {
  const _Tile({super.key, required this.participant});
  final Participant participant;

  @override
  Widget build(BuildContext context) {
    final pub = participant.getPublication(TrackSource.camera);
    final paused = pub is RemoteTrackPublication && pub.paused;
    final track = pub?.track;
    final showVideo = track != null && !(pub?.muted ?? true) && !paused;
    final name = participant.isLocal ? 'You' : (participant.name ?? participant.identity);
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: Stack(
        fit: StackFit.expand,
        children: [
          ColoredBox(
            color: Colors.blueGrey.shade800,
            child: showVideo
                ? VideoView(track: track)
                : Center(
                    child: Text(initials(name), style: const TextStyle(color: Colors.white, fontSize: 28)),
                  ),
          ),
          Positioned(
            left: 6,
            bottom: 4,
            child: Text(paused ? '$name (paused)' : name, style: const TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
  }
}
