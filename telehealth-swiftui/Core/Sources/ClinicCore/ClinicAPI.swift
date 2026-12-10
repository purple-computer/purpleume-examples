// The clinic server's routes, as the app calls them (server/lib/app.ts). The
// API key secret stays on the server; the app only gets connection tokens,
// and the patient only once the clinician has admitted them.
//
// The HTTP itself is behind a protocol: the app passes URLSession
// (App/Sources/URLSessionHTTP.swift), the tests pass a fake.
import Foundation

/// What one request answered.
public struct HTTPResult: Sendable {
    public let status: Int
    public let body: Data

    public init(status: Int, body: Data) {
        self.status = status
        self.body = body
    }
}

/// One request: GET without a body, or POST with a JSON body.
public protocol HTTPClient: Sendable {
    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult
}

/// An answer of the clinic server that was not a success, with its words. Status 0: unreachable.
public struct APIError: Error, Equatable, CustomStringConvertible {
    public let status: Int
    public let message: String

    public init(status: Int, _ message: String) {
        self.status = status
        self.message = message
    }

    public var description: String { message }
}

/// The status of a visit, as the server keeps it.
public enum VisitStatus: String, Sendable {
    case open, waiting, admitted, ended

    public init(_ value: String?) {
        self = VisitStatus(rawValue: (value ?? "").lowercased()) ?? .open
    }
}

/// A visit as the clinician sees it. `waitingSince` is in milliseconds since 1970, as the server sends it.
public struct Visit: Equatable, Sendable, Identifiable {
    public let id: String
    public let status: VisitStatus
    public let name: String?
    public let waitingSince: Int64?

    public init(id: String, status: VisitStatus, name: String?, waitingSince: Int64?) {
        self.id = id
        self.status = status
        self.name = name
        self.waitingSince = waitingSince
    }
}

/// The patient of one visit: the session the server sealed at check-in. The server made the identity.
public struct PatientSession: Equatable, Sendable {
    public let visitId: String
    public let session: String

    public init(visitId: String, session: String) {
        self.visitId = visitId
        self.session = session
    }
}

/// The clinic server's routes. Stateless: the sessions are passed in, so it can be
/// shared by the clinician's and the patient's side and used from any task.
public struct ClinicAPI: Sendable {
    private let base: URL
    private let http: HTTPClient

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    // Clinician. The passcode stands in for your clinicians' sign-in.

    public func signIn(passcode: String) async throws -> String {
        try string(try await send("POST", "/api/clinic/sign-in", body: ["passcode": passcode]), "session")
    }

    public func visits(clinician: String) async throws -> [Visit] {
        let list = try await send("GET", "/api/clinic/visits", bearer: clinician)["visits"] as? [Any] ?? []
        return list.compactMap { Self.visit($0) }
    }

    public func newVisit(clinician: String) async throws -> Visit {
        guard let v = Self.visit(try await send("POST", "/api/clinic/visits", bearer: clinician)) else {
            throw APIError(status: 200, "The clinic server sent no visit.")
        }
        return v
    }

    public func admit(clinician: String, visitId: String) async throws {
        _ = try await send("POST", "/api/clinic/visits/\(visitId)/admit", bearer: clinician)
    }

    /// Ends the visit: the server closes the room, which disconnects both sides.
    public func end(clinician: String, visitId: String) async throws {
        _ = try await send("POST", "/api/clinic/visits/\(visitId)/end", bearer: clinician)
    }

    public func clinicianToken(clinician: String, visitId: String) async throws -> String {
        try string(try await send("POST", "/api/clinic/visits/\(visitId)/token", bearer: clinician), "token")
    }

    // Patient.

    /// Checks in to the waiting room. The earlier session for this visit keeps it the same patient.
    public func checkIn(visitId: String, name: String, before: PatientSession?) async throws -> PatientSession {
        let bearer = before?.visitId == visitId ? before?.session : nil
        let data = try await send("POST", "/api/visits/\(visitId)/check-in", bearer: bearer, body: ["name": name])
        return PatientSession(visitId: visitId, session: try string(data, "session"))
    }

    public func status(_ me: PatientSession) async throws -> VisitStatus {
        VisitStatus(try await send("GET", "/api/visits/\(me.visitId)/status", bearer: me.session)["status"] as? String)
    }

    /// The patient's token: 403 until the clinician has admitted this patient, 410 after the visit ended.
    public func patientToken(_ me: PatientSession) async throws -> String {
        try string(try await send("POST", "/api/visits/\(me.visitId)/token", bearer: me.session), "token")
    }

    private func send(_ method: String, _ path: String, bearer: String? = nil, body: [String: String] = [:]) async throws -> [String: Any] {
        let url = URL(string: base.absoluteString + path)!
        let json = method == "GET" ? nil : try JSONSerialization.data(withJSONObject: body)
        let result: HTTPResult
        do {
            result = try await http.send(method, url, json: json, bearer: bearer)
        } catch {
            throw APIError(status: 0, "Cannot reach the clinic server at \(base.absoluteString) (\(error.localizedDescription))")
        }
        let data = (try? JSONSerialization.jsonObject(with: result.body)) as? [String: Any] ?? [:]
        guard (200...299).contains(result.status) else {
            let text = (data["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            throw APIError(status: result.status, text ?? "The clinic server answered \(result.status).")
        }
        return data
    }

    private func string(_ data: [String: Any], _ key: String) throws -> String {
        guard let value = data[key] as? String, !value.isEmpty else { throw APIError(status: 200, "The clinic server sent no \(key).") }
        return value
    }

    private static func visit(_ value: Any) -> Visit? {
        guard let j = value as? [String: Any], let id = j["id"] as? String else { return nil }
        let name = (j["name"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return Visit(id: id, status: VisitStatus(j["status"] as? String), name: name, waitingSince: millis(j["waitingSince"]))
    }

    /// A number of milliseconds, whether JSONSerialization gives an Int or a Double (it differs on Linux).
    private static func millis(_ value: Any?) -> Int64? {
        if let n = value as? Int { return Int64(n) }
        if let n = value as? Double { return Int64(n) }
        return nil
    }
}
