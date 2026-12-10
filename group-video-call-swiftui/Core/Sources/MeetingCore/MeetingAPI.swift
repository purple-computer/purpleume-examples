// The three routes of the server in server/, as the app calls them. The API
// key secret stays there; the app never picks a room or an identity.
//
//   POST /api/meetings { passcode }            -> { id }
//   POST /api/meetings/<id>/join { name }      -> { session, identity }
//   POST /api/meetings/<id>/token (Bearer)     -> { token }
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

/// One POST with a JSON body.
public protocol HTTPClient: Sendable {
    func post(_ url: URL, json: Data, bearer: String?) async throws -> HTTPResult
}

/// An answer of the server that was not a success, with its message. `status` 0: the server was not reached.
public struct APIError: Error, Equatable, CustomStringConvertible {
    public let status: Int
    public let message: String

    public init(status: Int, message: String) {
        self.status = status
        self.message = message
    }

    public var description: String { message }
}

/// Who joins which meeting: the server's signed session, kept by the app.
public struct Attendee: Equatable, Sendable {
    public let meetingId: String
    public let session: String
    public let identity: String

    public init(meetingId: String, session: String, identity: String) {
        self.meetingId = meetingId
        self.session = session
        self.identity = identity
    }
}

public struct MeetingAPI: Sendable {
    private let base: URL
    private let http: HTTPClient

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    /// Capitals and spaces in a typed id do not matter.
    public static func tidy(_ meetingId: String) -> String {
        meetingId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    /// A new meeting id. The passcode stands in for your sign-in.
    public func newMeeting(passcode: String) async throws -> String {
        try string(try await post("/api/meetings", ["passcode": passcode]), "id")
    }

    /// Enters a name for a meeting; the server makes the identity and seals it into a session.
    public func join(meetingId: String, name: String) async throws -> Attendee {
        let id = Self.tidy(meetingId)
        let body = try await post("/api/meetings/\(segment(id))/join", ["name": name])
        return Attendee(meetingId: id, session: try string(body, "session"), identity: try string(body, "identity"))
    }

    /// A token for the meeting's room; also the SDK's tokenProvider when it reconnects.
    public func token(_ attendee: Attendee) async throws -> String {
        try string(try await post("/api/meetings/\(segment(attendee.meetingId))/token", [:], bearer: attendee.session), "token")
    }

    private func segment(_ id: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_")
        return id.addingPercentEncoding(withAllowedCharacters: allowed) ?? id
    }

    private func string(_ body: [String: Any], _ key: String) throws -> String {
        guard let value = body[key] as? String, !value.isEmpty else {
            throw APIError(status: 200, message: "The server sent no \(key).")
        }
        return value
    }

    private func post(_ path: String, _ json: [String: String], bearer: String? = nil) async throws -> [String: Any] {
        guard let url = URL(string: base.absoluteString.trimmingSuffix("/") + path) else {
            throw APIError(status: 0, message: "Not a valid address: \(base.absoluteString)\(path)")
        }
        let data = try JSONSerialization.data(withJSONObject: json)
        let result: HTTPResult
        do {
            result = try await http.post(url, json: data, bearer: bearer)
        } catch {
            throw APIError(status: 0, message: "Cannot reach the server at \(base.absoluteString) (\(error.localizedDescription))")
        }
        let body = (try? JSONSerialization.jsonObject(with: result.body)) as? [String: Any] ?? [:]
        guard result.status == 200 else {
            let text = (body["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            throw APIError(status: result.status, message: text ?? "The server answered \(result.status)")
        }
        return body
    }
}

extension String {
    func trimmingSuffix(_ suffix: String) -> String {
        var s = self
        while s.hasSuffix(suffix) { s.removeLast(suffix.count) }
        return s
    }
}
