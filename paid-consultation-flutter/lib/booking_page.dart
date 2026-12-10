import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import 'booking_rules.dart';
import 'call_page.dart';
import 'consult_api.dart';

/// One booking, for the client or the consultant: the payment's status from
/// the server, a countdown, and Join from five minutes before the start.
/// It asks again every few seconds and whenever the app comes back to the
/// foreground, for example from Stripe Checkout in the browser.
class BookingPage extends StatefulWidget {
  const BookingPage({super.key, required this.api, required this.bookingId, required this.session, this.checkoutUrl});
  final ConsultApi api;
  final String bookingId;
  final String session;

  /// Set right after booking: the app opens it in the browser.
  final String? checkoutUrl;

  @override
  State<BookingPage> createState() => _BookingPageState();
}

class _BookingPageState extends State<BookingPage> with WidgetsBindingObserver {
  BookingView? _view;
  Timer? _poll;
  Timer? _tick;
  String _error = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) => _refresh());
    _tick = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
    final url = widget.checkoutUrl;
    if (url != null) _openCheckout(url);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back from the browser: the webhook may have arrived meanwhile.
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _openCheckout(String url) async {
    // Checkout runs in the system browser. Its success page links back to
    // the app, but only the server, told by Stripe's webhook, marks the
    // booking paid.
    if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) {
      setState(() => _error = 'Could not open the browser for the payment.');
    }
  }

  Future<void> _refresh() async {
    try {
      final view = await widget.api.booking(widget.bookingId, widget.session);
      if (mounted) {
        setState(() {
          _view = view;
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
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final v = _view;
    final now = DateTime.now().add(v?.serverOffset ?? Duration.zero);
    final state = v == null ? null : joinState(status: v.status, now: now, joinFrom: v.joinFrom, end: v.end);
    return Scaffold(
      appBar: AppBar(title: const Text('Booking')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (v != null) ...[
              Text('${when(v.start)} to ${when(v.end)}, with ${v.clientName}', style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 12),
              Text(switch (state!) {
                JoinState.waitingForPayment => 'Waiting for Stripe to confirm the payment.',
                JoinState.expired => 'The payment was not completed in time. The slot is free again.',
                JoinState.tooEarly => 'Paid. You can join in ${countdown(v.joinFrom.difference(now))}.',
                JoinState.open => 'Paid. The consultation is open: ${countdown(v.end.difference(now))} left.',
                JoinState.ended => 'The consultation has ended.',
              }),
              const SizedBox(height: 16),
              if (state == JoinState.waitingForPayment && v.checkoutUrl != null)
                OutlinedButton(onPressed: () => _openCheckout(v.checkoutUrl!), child: const Text('Back to the payment')),
              FilledButton(
                key: const Key('join'),
                onPressed: state == JoinState.open
                    ? () => Navigator.of(context).push(MaterialPageRoute<void>(
                          builder: (_) => CallPage(api: widget.api, booking: v, session: widget.session),
                        ))
                    : null,
                child: const Text('Join'),
              ),
            ],
            if (_error.isNotEmpty) Text(_error),
          ],
        ),
      ),
    );
  }
}
