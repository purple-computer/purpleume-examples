import 'package:flutter/foundation.dart';

/// The consultation server in server/. Build with
/// `--dart-define=SERVER_URL=https://...` for a deployed one. Without it, the
/// server on your computer: the Android emulator reaches it as 10.0.2.2, the
/// iOS Simulator as 127.0.0.1.
String serverUrl() {
  const fromBuild = String.fromEnvironment('SERVER_URL');
  if (fromBuild.isNotEmpty) return fromBuild;
  return defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
}
