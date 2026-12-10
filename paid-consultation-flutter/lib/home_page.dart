import 'package:material_ui/material_ui.dart';

import 'booking_page.dart';
import 'booking_rules.dart';
import 'consult_api.dart';

/// Two tabs: the client books a free slot and pays; the consultant signs in,
/// publishes slots and opens the bookings.
class HomePage extends StatelessWidget {
  const HomePage({super.key, required this.api});
  final ConsultApi api;

  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: const Text('Consultation'),
            bottom: const TabBar(tabs: [Tab(text: 'Book'), Tab(text: 'Consultant')]),
          ),
          body: TabBarView(children: [_ClientTab(api: api), _ConsultantTab(api: api)]),
        ),
      );
}

class _ClientTab extends StatefulWidget {
  const _ClientTab({required this.api});
  final ConsultApi api;

  @override
  State<_ClientTab> createState() => _ClientTabState();
}

class _ClientTabState extends State<_ClientTab> {
  final _name = TextEditingController();
  List<Slot> _slots = [];

  /// The client's session, from the first booking. Kept in memory here; your
  /// app would sign the client in instead.
  String? _session;
  final List<NewBooking> _mine = [];
  String _status = '';

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    try {
      final slots = await widget.api.freeSlots();
      if (mounted) setState(() => _slots = slots);
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _book(Slot slot) async {
    try {
      final b = await widget.api.book(slot.id, _name.text, session: _session);
      setState(() {
        _session = b.session;
        _mine.insert(0, b);
      });
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => BookingPage(api: widget.api, bookingId: b.bookingId, session: b.session, checkoutUrl: b.checkoutUrl),
      ));
      await _refresh();
    } catch (e) {
      setState(() => _status = '$e');
    }
  }

  @override
  Widget build(BuildContext context) => RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TextField(key: const Key('name'), controller: _name, decoration: const InputDecoration(labelText: 'Your name')),
            const SizedBox(height: 12),
            if (_slots.isEmpty) const Text('No free slots. Pull down to refresh.'),
            for (final s in _slots)
              ListTile(
                title: Text('${when(s.start)}, ${s.end.difference(s.start).inMinutes} minutes'),
                subtitle: Text(price(s.price, s.currency)),
                trailing: FilledButton(onPressed: () => _book(s), child: const Text('Book')),
              ),
            if (_mine.isNotEmpty) const Divider(),
            for (final b in _mine)
              ListTile(
                title: const Text('Your booking'),
                trailing: OutlinedButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => BookingPage(api: widget.api, bookingId: b.bookingId, session: b.session),
                  )),
                  child: const Text('Open'),
                ),
              ),
            Text(_status),
          ],
        ),
      );
}

class _ConsultantTab extends StatefulWidget {
  const _ConsultantTab({required this.api});
  final ConsultApi api;

  @override
  State<_ConsultantTab> createState() => _ConsultantTabState();
}

class _ConsultantTabState extends State<_ConsultantTab> {
  final _passcode = TextEditingController();
  final _inMinutes = TextEditingController(text: '10');
  final _length = TextEditingController(text: '30');
  final _price = TextEditingController(text: '3000');
  String? _session;
  List<Slot> _slots = [];
  String _status = '';

  Future<void> _run(Future<void> Function() action) async {
    try {
      setState(() => _status = '');
      await action();
    } catch (e) {
      if (mounted) setState(() => _status = '$e');
    }
  }

  Future<void> _refresh() => _run(() async {
        final slots = await widget.api.consultantSlots(_session!);
        if (mounted) setState(() => _slots = slots);
      });

  @override
  Widget build(BuildContext context) {
    final session = _session;
    if (session == null) {
      return ListView(padding: const EdgeInsets.all(16), children: [
        TextField(controller: _passcode, obscureText: true, decoration: const InputDecoration(labelText: 'Consultant passcode')),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: () => _run(() async {
            final s = await widget.api.signIn(_passcode.text);
            setState(() => _session = s);
            await _refresh();
          }),
          child: const Text('Sign in'),
        ),
        Text(_status),
      ]);
    }
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        Row(children: [
          Expanded(child: TextField(controller: _inMinutes, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Starts in (min)'))),
          const SizedBox(width: 8),
          Expanded(child: TextField(controller: _length, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Length (min)'))),
          const SizedBox(width: 8),
          Expanded(child: TextField(controller: _price, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Price (cents)'))),
        ]),
        const SizedBox(height: 8),
        OutlinedButton(
          onPressed: () => _run(() async {
            final start = DateTime.now().add(Duration(minutes: int.tryParse(_inMinutes.text) ?? 10));
            await widget.api.addSlot(session, start, int.tryParse(_length.text) ?? 30, int.tryParse(_price.text) ?? 0);
            await _refresh();
          }),
          child: const Text('Publish slot'),
        ),
        Text(_status),
        for (final s in _slots)
          ListTile(
            title: Text('${when(s.start)}, ${s.end.difference(s.start).inMinutes} minutes, ${price(s.price, s.currency)}'),
            subtitle: Text(s.booking == null ? 'Free' : '${s.booking!.clientName}: ${s.booking!.status}'),
            trailing: s.booking == null
                ? null
                : OutlinedButton(
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                      builder: (_) => BookingPage(api: widget.api, bookingId: s.booking!.id, session: session),
                    )),
                    child: const Text('Open'),
                  ),
          ),
      ]),
    );
  }
}
