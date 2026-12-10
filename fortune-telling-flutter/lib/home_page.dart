import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'reading_page.dart';
import 'reading_rules.dart';
import 'readings_api.dart';

/// Two tabs: a client buys a reading of up to 10, 20 or 30 minutes; the
/// reader signs in, says they are available and opens the paid readings.
class HomePage extends StatelessWidget {
  const HomePage({super.key, required this.api});
  final ReadingsApi api;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Readings'),
            bottom: const TabBar(tabs: [Tab(text: 'Get a reading'), Tab(text: 'Reader')]),
          ),
          body: TabBarView(children: [_ClientTab(api: api), _ReaderTab(api: api)]),
        ),
      );
}

class _ClientTab extends StatefulWidget {
  const _ClientTab({required this.api});
  final ReadingsApi api;

  @override
  State<_ClientTab> createState() => _ClientTabState();
}

class _ClientTabState extends State<_ClientTab> {
  final _name = TextEditingController();
  ShopStatus? _shop;
  int? _minutes;

  /// The client's session, from the first reading. Kept in memory here;
  /// your app would sign the client in instead.
  String? _session;
  String _status = '';

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    try {
      final s = await widget.api.status();
      if (mounted) setState(() => _shop = s);
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _start() async {
    try {
      final r = await widget.api.start(_minutes!, _name.text, session: _session);
      _session = r.session;
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => ReadingPage(api: widget.api, readingId: r.readingId, session: r.session, checkoutUrl: r.checkoutUrl),
      ));
    } catch (e) {
      setState(() => _status = '$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final shop = _shop;
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        if (shop != null) ...[
          Text(shop.readerAvailable ? 'The reader is available.' : 'The reader is not available right now.'),
          Text('${money(shop.pricePerMinute, shop.currency)} a minute. The first 30 seconds are free; you pay only the minutes used.'),
          const SizedBox(height: 12),
          TextField(key: const Key('name'), controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
          const SizedBox(height: 12),
          Wrap(spacing: 8, children: [
            for (final m in shop.choices)
              ChoiceChip(
                label: Text('Up to $m min (hold ${money(m * shop.pricePerMinute, shop.currency)})'),
                selected: _minutes == m,
                onSelected: (_) => setState(() => _minutes = m),
              ),
          ]),
          const SizedBox(height: 12),
          FilledButton(onPressed: shop.readerAvailable && _minutes != null ? _start : null, child: const Text('Continue to payment')),
        ],
        Text(_status),
      ]),
    );
  }
}

class _ReaderTab extends StatefulWidget {
  const _ReaderTab({required this.api});
  final ReadingsApi api;

  @override
  State<_ReaderTab> createState() => _ReaderTabState();
}

class _ReaderTabState extends State<_ReaderTab> {
  final _passcode = TextEditingController();
  String? _session;
  bool _available = false;
  Timer? _heartbeat;
  List<ReaderItem> _readings = [];
  String _status = '';

  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  /// While available, the app tells the server every 10 seconds, and reads
  /// the list of paid readings.
  void _setAvailable(bool on) {
    setState(() => _available = on);
    _heartbeat?.cancel();
    Future<void> beat() => _run(() async {
          await widget.api.setAvailable(_session!, _available);
          final list = await widget.api.readerReadings(_session!);
          if (mounted) setState(() => _readings = list);
        });
    beat();
    if (on) _heartbeat = Timer.periodic(const Duration(seconds: 10), (_) => beat());
  }

  @override
  void dispose() {
    _heartbeat?.cancel();
    final s = _session;
    if (s != null && _available) widget.api.setAvailable(s, false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final session = _session;
    if (session == null) {
      return ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _passcode, obscureText: true, decoration: const InputDecoration(labelText: 'Reader passcode')),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: () => _run(() async {
            final s = await widget.api.readerSignIn(_passcode.text);
            setState(() => _session = s);
            _setAvailable(false);
          }),
          child: const Text('Sign in'),
        ),
        Text(_status),
      ]);
    }
    return ListView(padding: const EdgeInsets.all(16), children: [
      SwitchListTile(title: const Text('Available for new readings'), value: _available, onChanged: _setAvailable),
      Text(_status),
      for (final r in _readings)
        ListTile(
          title: Text('${r.clientName}, up to ${r.maxMinutes} min'),
          subtitle: Text(r.ended ? 'Ended (${r.status})' : 'Paid, waiting'),
          trailing: OutlinedButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
              builder: (_) => ReadingPage(api: widget.api, readingId: r.id, session: session),
            )),
            child: const Text('Open'),
          ),
        ),
    ]);
  }
}
