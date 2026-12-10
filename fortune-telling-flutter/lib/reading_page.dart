import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'call_page.dart';
import 'reading_rules.dart';
import 'readings_api.dart';

/// One reading, for the client or the reader: the payment's state from the
/// server, the minutes so far, Join and End the reading. It asks every few
/// seconds and whenever the app comes back from Stripe Checkout.
class ReadingPage extends StatefulWidget {
  const ReadingPage({super.key, required this.api, required this.readingId, required this.session, this.checkoutUrl});
  final ReadingsApi api;
  final String readingId;
  final String session;
  final String? checkoutUrl;

  @override
  State<ReadingPage> createState() => _ReadingPageState();
}

class _ReadingPageState extends State<ReadingPage> with WidgetsBindingObserver {
  Reading? _reading;
  Timer? _poll;
  String _error = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) => _refresh());
    final url = widget.checkoutUrl;
    if (url != null) _openCheckout(url);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _openCheckout(String url) async {
    // Checkout runs in the system browser and puts a hold on the card. Only
    // Stripe's webhook to the server makes the reading start.
    if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) {
      setState(() => _error = 'Could not open the browser for the payment.');
    }
  }

  Future<void> _refresh() async {
    try {
      final r = await widget.api.reading(widget.readingId, widget.session);
      if (mounted) {
        setState(() {
          _reading = r;
          _error = '';
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final r = _reading;
    return Scaffold(
      appBar: AppBar(title: Text(r == null ? 'Reading' : 'Reading with ${r.clientName}')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (r != null) ...[
              Text(describe(r), style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 16),
              if (r.status == 'pending' && r.checkoutUrl != null)
                OutlinedButton(onPressed: () => _openCheckout(r.checkoutUrl!), child: const Text('Back to the payment')),
              FilledButton(
                key: const Key('join'),
                onPressed: canJoin(r)
                    ? () async {
                        await Navigator.of(context).push(MaterialPageRoute<void>(
                          builder: (_) => CallPage(api: widget.api, readingId: r.id, session: widget.session),
                        ));
                        await _refresh();
                      }
                    : null,
                child: const Text('Join'),
              ),
              if (canJoin(r))
                TextButton(
                  onPressed: () async {
                    await widget.api.end(r.id, widget.session);
                    await _refresh();
                  },
                  child: const Text('End the reading'),
                ),
            ],
            if (_error.isNotEmpty) Text(_error),
          ],
        ),
      ),
    );
  }
}
