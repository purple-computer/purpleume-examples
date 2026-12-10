// The voice chat server: matching, tokens, leaving and reports.
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'models.dart';

/// Where the server in server/ runs. The Android emulator reaches your
/// computer as 10.0.2.2, the iOS Simulator as 127.0.0.1. For phones, build
/// with `--dart-define=VOICE_SERVER=https://your-server.example.com`.
String defaultServer() {
  const configured = String.fromEnvironment('VOICE_SERVER');
  if (configured.isNotEmpty) return configured;
  return Platform.isAndroid ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
}

/// An error the server answered with, in its own words.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => message;
}

/// Where the app keeps the anonymous device id the server gave it.
abstract class DeviceStore {
  Future<String?> read();
  Future<void> write(String device);
}

class PrefsDeviceStore implements DeviceStore {
  static const _key = 'voice-device';
  @override
  Future<String?> read() async => (await SharedPreferences.getInstance()).getString(_key);
  @override
  Future<void> write(String device) async => (await SharedPreferences.getInstance()).setString(_key, device);
}

class VoiceApi {
  VoiceApi(this.baseUrl, this.devices, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final DeviceStore devices;
  final http.Client _client;

  Future<http.Response> _post(String path) async {
    final device = await devices.read();
    try {
      return await _client.post(Uri.parse('$baseUrl$path'), headers: {if (device != null) 'authorization': 'Bearer $device'});
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the voice chat server at $baseUrl ($e)');
    }
  }

  Map<String, dynamic> _json(http.Response res) {
    try {
      return jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      return {'error': 'The server answered ${res.statusCode}'};
    }
  }

  /// Pairs you with someone, or keeps you waiting. Called about once a
  /// second while waiting. The first answer carries a new device id: it is
  /// kept on the phone, so a ban follows the device, not the nickname.
  Future<MatchResult> match() async {
    final res = await _post('/api/match');
    final body = _json(res);
    if (body['device'] case final String device) await devices.write(device);
    if (res.statusCode == 403) return const MatchResult(status: 'banned');
    if (res.statusCode != 200) throw ApiException(res.statusCode, body['error'] as String? ?? 'error ${res.statusCode}');
    return MatchResult.fromJson(body);
  }

  /// A fresh token for the current match: the SDK's getToken when it reconnects.
  Future<String> token() async {
    final res = await _post('/api/token');
    final body = _json(res);
    if (res.statusCode != 200) throw ApiException(res.statusCode, body['error'] as String? ?? 'no match');
    return body['token'] as String;
  }

  /// Out of the queue and out of the match, before Next or stopping.
  Future<void> leave() async {
    await _post('/api/leave');
  }

  /// Reports the stranger of the current match. The server knows who that is.
  Future<void> report() async {
    final res = await _post('/api/report');
    if (res.statusCode != 204) throw ApiException(res.statusCode, _json(res)['error'] as String? ?? 'not reported');
  }
}
