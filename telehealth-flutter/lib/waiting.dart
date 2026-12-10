// The waiting room's rules, kept apart from the widgets so that they can be
// tested.

/// The visit id in what the patient pasted: the id itself, or a message or a
/// link that contains it. Null when there is none.
String? visitIdIn(String text) => RegExp(r'\b[0-9a-f]{24}\b').firstMatch(text.toLowerCase())?.group(0);

/// How often the waiting room asks for the visit's status.
const pollEvery = Duration(seconds: 3);

/// After this long the waiting room stops asking and offers Keep waiting.
const giveUpAfter = Duration(hours: 1);

/// Whether the waiting room should ask again, `waited` after it started.
bool keepPolling(Duration waited) => waited < giveUpAfter;

/// "just now", "1 min", "12 min", "1 h 5 min": how long someone has waited.
String waitedFor(Duration d) {
  if (d.inMinutes < 1) return 'just now';
  if (d.inHours < 1) return '${d.inMinutes} min';
  final m = d.inMinutes % 60;
  return m == 0 ? '${d.inHours} h' : '${d.inHours} h $m min';
}
