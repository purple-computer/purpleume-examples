import 'dart:convert';

import 'package:http/http.dart' as http;

/// An answer of the clinic server that was not a success, with its message.
class ApiException implements Exception {
  const ApiException(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

/// The status of a visit, as the server keeps it.
enum VisitStatus {
  open,
  waiting,
  admitted,
  ended;

  static VisitStatus of(Object? value) => values.firstWhere((s) => s.name == value, orElse: () => open);
}

/// A visit as the clinician sees it.
class Visit {
  const Visit({required this.id, required this.status, this.name, this.waitingSince});
  final String id;
  final VisitStatus status;
  final String? name;
  final DateTime? waitingSince;

  static Visit fromJson(Map<String, dynamic> j) => Visit(
        id: j['id'] as String,
        status: VisitStatus.of(j['status']),
        name: j['name'] as String?,
        waitingSince: j['waitingSince'] == null ? null : DateTime.fromMillisecondsSinceEpoch(j['waitingSince'] as int),
      );
}

/// The patient of one visit: the session the server sealed at check-in. The
/// server made the identity; the app cannot change it.
class PatientSession {
  const PatientSession(this.visitId, this.session);
  final String visitId;
  final String session;
}

/// The clinic server's routes. The API key secret stays on the server; the
/// app only gets connection tokens, and the patient only once admitted.
class ClinicApi {
  ClinicApi(this.baseUrl, {http.Client? client}) : _client = client ?? http.Client();
  final String baseUrl;
  final http.Client _client;

  Future<Map<String, dynamic>> _send(String method, String path, {String? bearer, Map<String, dynamic>? body}) async {
    final http.Response res;
    try {
      final req = http.Request(method, Uri.parse('$baseUrl$path'))
        ..headers['content-type'] = 'application/json';
      if (bearer != null) req.headers['authorization'] = 'Bearer $bearer';
      if (body != null) req.body = jsonEncode(body);
      res = await http.Response.fromStream(await _client.send(req)).timeout(const Duration(seconds: 15));
    } on Exception catch (e) {
      throw ApiException(0, 'Cannot reach the clinic server at $baseUrl ($e)');
    }
    Map<String, dynamic> data;
    try {
      data = jsonDecode(res.body) as Map<String, dynamic>;
    } on FormatException {
      data = {};
    }
    if (res.statusCode < 200 || res.statusCode > 299) {
      throw ApiException(res.statusCode, data['error'] as String? ?? 'The clinic server answered ${res.statusCode}');
    }
    return data;
  }

  // Clinician. The passcode stands in for your clinicians' sign-in.
  Future<String> signIn(String passcode) async =>
      (await _send('POST', '/api/clinic/sign-in', body: {'passcode': passcode}))['session'] as String;

  Future<List<Visit>> visits(String clinician) async {
    final data = await _send('GET', '/api/clinic/visits', bearer: clinician);
    return [for (final v in data['visits'] as List) Visit.fromJson(v as Map<String, dynamic>)];
  }

  Future<Visit> newVisit(String clinician) async => Visit.fromJson(await _send('POST', '/api/clinic/visits', bearer: clinician));

  Future<void> admit(String clinician, String visitId) => _send('POST', '/api/clinic/visits/$visitId/admit', bearer: clinician);

  /// Ends the visit: the server closes the room, which disconnects both sides.
  Future<void> end(String clinician, String visitId) => _send('POST', '/api/clinic/visits/$visitId/end', bearer: clinician);

  Future<String> clinicianToken(String clinician, String visitId) async =>
      (await _send('POST', '/api/clinic/visits/$visitId/token', bearer: clinician))['token'] as String;

  // Patient.

  /// Checks in to the waiting room. Sends the earlier session for this visit,
  /// if any, so that checking in again stays the same patient.
  Future<PatientSession> checkIn(String visitId, String name, {PatientSession? before}) async {
    final data = await _send(
      'POST',
      '/api/visits/$visitId/check-in',
      bearer: before?.visitId == visitId ? before!.session : null,
      body: {'name': name},
    );
    return PatientSession(visitId, data['session'] as String);
  }

  Future<VisitStatus> status(PatientSession me) async =>
      VisitStatus.of((await _send('GET', '/api/visits/${me.visitId}/status', bearer: me.session))['status']);

  /// The patient's token: the server answers 403 until the clinician has
  /// admitted this patient, and 410 after the visit ended.
  Future<String> patientToken(PatientSession me) async =>
      (await _send('POST', '/api/visits/${me.visitId}/token', bearer: me.session))['token'] as String;
}
