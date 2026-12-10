// The show: the host's video, the product card, comments, Buy for viewers,
// and the host's product strip, Pin and End show.
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:purpleume/purpleume.dart';

import 'api.dart';
import 'models.dart';
import 'show_controller.dart';

class ShowPage extends StatefulWidget {
  const ShowPage({super.key, required this.api});
  final ShowApi api;

  @override
  State<ShowPage> createState() => _ShowPageState();
}

class _ShowPageState extends State<ShowPage> {
  late final ShowController _show = ShowController(widget.api);
  late final bool _host = widget.api.session!.isHost;
  Room? _room;
  String _status = 'Connecting...';

  @override
  void initState() {
    super.initState();
    _show.addListener(_onShow);
    _show.start();
    _connect();
  }

  Future<void> _connect() async {
    // purpleume:excerpt start
    Room? room;
    try {
      // Only the host goes on camera, so only the host is asked for the
      // camera and the microphone. iOS asks by itself when the camera starts.
      if (_host && defaultTargetPlatform == TargetPlatform.android) {
        await [Permission.camera, Permission.microphone].request();
      }
      // getToken: the SDK asks for a fresh token when it reconnects.
      room = await Room.connect(await widget.api.token(), options: ConnectOptions(getToken: widget.api.token));
      room.events.listen(_onEvent);
      if (!mounted) {
        await room.disconnect();
        return;
      }
      setState(() {
        _room = room;
        _status = _host ? 'You are live.' : 'Watching.';
      });
    } catch (e) {
      await room?.disconnect();
      setState(() => _status = 'Could not join: ${_describe(e)}');
      return;
    }
    if (!_host) return;
    try {
      // Simulcast is on by default: viewers on a weak connection get a smaller layer.
      await room.localParticipant.publishCamera();
      await room.localParticipant.publishMicrophone();
    } catch (e) {
      setState(() => _status = 'Camera or microphone: ${_describe(e)}');
    }
    // purpleume:excerpt end
  }

  void _onEvent(RoomEvent e) {
    switch (e) {
      case Reconnecting():
        setState(() => _status = 'Reconnecting...');
      case Reconnected():
        setState(() => _status = _host ? 'You are live.' : 'Watching.');
      case Disconnected(:final reason):
        setState(() => _room = null);
        // room_closed: the host pressed End show. The feed says so as well.
        if (reason == DisconnectReason.roomClosed) {
          _show.poll();
        } else if (reason != DisconnectReason.clientInitiated) {
          setState(() => _status = 'Disconnected: ${reason.value}');
        }
      default:
        break;
    }
  }

  void _onShow() {
    if (_show.ended && mounted) {
      _show.removeListener(_onShow);
      _room?.disconnect();
      Navigator.of(context).pushReplacement(MaterialPageRoute<void>(builder: (_) => EndedPage(shown: _show.shown)));
    }
  }

  String _describe(Object e) => e is PurpleumeException ? '${e.code.value}: ${e.message}' : '$e';

  void _note(String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> _try(Future<void> Function() action) async {
    try {
      await action();
    } on ApiException catch (e) {
      _note(e.message);
    }
  }

  Future<void> _endShow() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('End the show?'),
        content: const Text('Every viewer leaves the room.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('End show')),
        ],
      ),
    );
    if (sure == true) await _try(widget.api.endShow);
  }

  /// A sheet over the video: the stream keeps playing behind it.
  Future<void> _checkout(ProductCard card) async {
    final buy = await showModalBottomSheet<bool>(
      context: context,
      builder: (context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('${card.name}, ${formatPrice(card.price, card.currency)}', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 16),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Place order (demo)')),
          ],
        ),
      ),
    );
    if (buy != true) return;
    await _try(() async {
      final order = await widget.api.buy(card.id);
      _note('Thank you! Order ${order.substring(0, 12)} is placed.');
      await _show.poll();
    });
  }

  @override
  void dispose() {
    _show.removeListener(_onShow);
    _show.dispose();
    _room?.disconnect();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    return Scaffold(
      appBar: AppBar(
        title: Text(_host ? 'Your show' : 'Live shop'),
        actions: [if (_host) TextButton(onPressed: _endShow, child: const Text('End show'))],
      ),
      body: SafeArea(
        child: Column(
          children: [
            AspectRatio(
              aspectRatio: 3 / 4,
              child: room == null ? const ColoredBox(color: Colors.black) : _HostVideo(room: room),
            ),
            ListenableBuilder(
              listenable: Listenable.merge([_show, ?room]),
              builder: (context, _) => Expanded(
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.all(8),
                      child: Text(
                        '$_status ${room == null ? '' : '${room.remoteParticipants.length + 1} in the room'}'
                        '${_show.error == null ? '' : ' · ${_show.error}'}',
                      ),
                    ),
                    if (_show.pinned case final p?) Text('Pinned: ${p.from}: ${p.text}', style: const TextStyle(fontWeight: FontWeight.bold)),
                    _CardSlot(card: _show.card, onBuy: _host ? null : _checkout),
                    if (_host)
                      _ProductStrip(
                        products: widget.api.session!.products,
                        onScreen: _show.card?.id,
                        onShow: (id) => _try(() => _show.show(id)),
                      ),
                    Expanded(
                      child: _Comments(
                        comments: _show.comments,
                        me: widget.api.session!.identity,
                        onPin: _host ? (c) => _try(() => _show.pin(c)) : null,
                      ),
                    ),
                    _CommentBox(onSend: (text) => _try(() => _show.comment(text))),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The host's camera: your own preview when you host, the host's video when you watch.
class _HostVideo extends StatelessWidget {
  const _HostVideo({required this.room});
  final Room room;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: room,
        builder: (context, _) {
          final Participant? host = isHostIdentity(room.localParticipant.identity)
              ? room.localParticipant
              : room.remoteParticipants.values.where((p) => isHostIdentity(p.identity)).firstOrNull;
          final camera = host?.getPublication(TrackSource.camera);
          final live = camera?.track != null && !(camera?.muted ?? true);
          return ColoredBox(
            color: Colors.black,
            child: live
                ? VideoView(track: camera!.track)
                : Center(
                    child: Text(host == null ? 'The show starts soon' : 'Camera off', style: const TextStyle(color: Colors.white)),
                  ),
          );
        },
      );
}

/// The product on screen. It slides in when the host shows another one.
class _CardSlot extends StatelessWidget {
  const _CardSlot({required this.card, required this.onBuy});
  final ProductCard? card;
  final void Function(ProductCard card)? onBuy;

  @override
  Widget build(BuildContext context) {
    final c = card;
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 300),
      transitionBuilder: (child, animation) => SlideTransition(
        position: Tween(begin: const Offset(0, 0.5), end: Offset.zero).animate(animation),
        child: FadeTransition(opacity: animation, child: child),
      ),
      child: c == null
          ? const SizedBox.shrink()
          : Card(
              key: ValueKey(c.id),
              child: ListTile(
                title: Text(c.name),
                subtitle: Text('${formatPrice(c.price, c.currency)} · ${c.stockLine}'),
                trailing: onBuy == null
                    ? null
                    : FilledButton(onPressed: c.soldOut ? null : () => onBuy!(c), child: const Text('Buy')),
              ),
            ),
    );
  }
}

class _ProductStrip extends StatelessWidget {
  const _ProductStrip({required this.products, required this.onScreen, required this.onShow});
  final List<Product> products;
  final String? onScreen;
  final void Function(String id) onShow;

  @override
  Widget build(BuildContext context) => SizedBox(
        height: 48,
        child: ListView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          children: [
            for (final p in products)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(p.id == onScreen ? '${p.name} (on screen)' : 'Show ${p.name}'),
                  selected: p.id == onScreen,
                  onSelected: (_) => onShow(p.id),
                ),
              ),
          ],
        ),
      );
}

class _Comments extends StatelessWidget {
  const _Comments({required this.comments, required this.me, required this.onPin});
  final List<Comment> comments;
  final String me;
  final void Function(Comment c)? onPin;

  @override
  Widget build(BuildContext context) => ListView(
        reverse: true,
        children: [
          for (final c in comments.reversed)
            ListTile(
              dense: true,
              title: Text('${c.from}${c.identity == me ? ' (you)' : ''}: ${c.text}'),
              trailing: onPin == null || c.identity == me ? null : TextButton(onPressed: () => onPin!(c), child: const Text('Pin')),
            ),
        ],
      );
}

class _CommentBox extends StatefulWidget {
  const _CommentBox({required this.onSend});
  final Future<void> Function(String text) onSend;

  @override
  State<_CommentBox> createState() => _CommentBoxState();
}

class _CommentBoxState extends State<_CommentBox> {
  final _text = TextEditingController();

  void _send() {
    final text = _text.text.trim();
    if (text.isEmpty) return;
    _text.clear();
    widget.onSend(text);
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Row(
          children: [
            Expanded(
              child: TextField(
                controller: _text,
                maxLength: 200,
                decoration: const InputDecoration(hintText: 'Say something', counterText: ''),
                onSubmitted: (_) => _send(),
              ),
            ),
            IconButton(onPressed: _send, icon: const Icon(Icons.send), tooltip: 'Send'),
          ],
        ),
      );
}

/// After the show: what was shown, for viewers who want to buy later.
class EndedPage extends StatelessWidget {
  const EndedPage({super.key, required this.shown});
  final List<ProductCard> shown;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('The show has ended')),
        body: ListView(
          children: [
            const Padding(padding: EdgeInsets.all(16), child: Text('Products of this show:')),
            for (final c in shown) ListTile(title: Text(c.name), subtitle: Text('${formatPrice(c.price, c.currency)} · ${c.stockLine}')),
          ],
        ),
      );
}
