// Who is on the stage, kept apart from the widgets so that it can be tested.
// The role a participant joined with is in the metadata of their token.
import 'dart:convert';

enum Role { host, speaker, listener }

Role roleOf(String? metadata) {
  try {
    final role = (jsonDecode(metadata ?? '{}') as Map<String, dynamic>)['role'];
    return switch (role) { 'host' => Role.host, 'speaker' => Role.speaker, _ => Role.listener };
  } catch (_) {
    return Role.listener;
  }
}

String topicOf(String? metadata) {
  try {
    final topic = (jsonDecode(metadata ?? '{}') as Map<String, dynamic>)['topic'];
    return topic is String ? topic : '';
  } catch (_) {
    return '';
  }
}

/// The stage (the host first) and the audience, from everyone's metadata.
({List<T> stage, List<T> audience}) splitStage<T>(Iterable<T> people, String? Function(T) metadata) {
  final stage = people.where((p) => roleOf(metadata(p)) != Role.listener).toList()
    ..sort((a, b) => (roleOf(metadata(a)) == Role.host ? 0 : 1) - (roleOf(metadata(b)) == Role.host ? 0 : 1));
  return (stage: stage, audience: people.where((p) => roleOf(metadata(p)) == Role.listener).toList());
}

/// What the listener's app does after asking the server for its state.
enum StageStep { none, offerStage, backToAudience }

StageStep nextStep({required Role role, required String? invite, required bool audience}) {
  if (role == Role.speaker && audience) return StageStep.backToAudience;
  if (role == Role.listener && invite != null) return StageStep.offerStage;
  return StageStep.none;
}
