// The routes of the server in server/, as the app calls them. The API key
// secret stays there: the app only ever holds a session the server signed
// and short-lived tokens.
//
//   GET  /api/talks                                   -> { talks: [...] }
//   POST /api/host/sign-in { passcode }               -> { session }
//   POST /api/talks (host)                            -> { id }
//   POST /api/talks/<id>/listen { name }              -> { session, identity }
//   POST /api/talks/<id>/token { invite?, topic? }    -> { token, role }
//   POST /api/talks/<id>/invite|audience|mute|remove (host) { identity, muted?, ban? }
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

/// One HTTP exchange. `json` is nil for a GET.
public protocol HTTPClient: Sendable {
    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult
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

/// A talk with someone in it now.
public struct LiveTalk: Equatable, Identifiable, Sendable {
    public let id: String
    public let topic: String
    public let speakers: [String]
    public let listeners: Int

    public init(id: String, topic: String, speakers: [String], listeners: Int) {
        self.id = id
        self.topic = topic
        self.speakers = speakers
        self.listeners = listeners
    }
}

/// A token and the role the server gave with it.
public struct TalkToken: Equatable, Sendable {
    public let token: String
    public let role: String

    public init(token: String, role: String) {
        self.token = token
        self.role = role
    }
}

public struct TalksAPI: Sendable {
    private let base: URL
    private let http: HTTPClient

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    public func liveTalks() async throws -> [LiveTalk] {
        let body = try await call("GET", "/api/talks")
        let talks = body["talks"] as? [[String: Any]] ?? []
        return talks.compactMap { t in
            guard let id = t["id"] as? String else { return nil }
            return LiveTalk(id: id, topic: t["topic"] as? String ?? "", speakers: t["speakers"] as? [String] ?? [], listeners: t["listeners"] as? Int ?? 0)
        }
    }

    /// The host's sign-in. The passcode stands in for your sign-in.
    public func hostSignIn(passcode: String) async throws -> String {
        try string(try await call("POST", "/api/host/sign-in", json: ["passcode": passcode]), "session")
    }

    public func newTalk(hostSession: String) async throws -> String {
        try string(try await call("POST", "/api/talks", bearer: hostSession, json: [:]), "id")
    }

    /// Enters a name for a talk; the server makes the identity and returns the listener's session.
    public func listen(talkId: String, name: String) async throws -> String {
        try string(try await call("POST", "/api/talks/\(talkId)/listen", json: ["name": name]), "session")
    }

    /// The token for your role. With an invitation of the host, a speaker's.
    public func token(talkId: String, session: String, invite: String? = nil, topic: String? = nil) async throws -> TalkToken {
        var json: [String: Any] = [:]
        if let invite { json["invite"] = invite }
        if let topic { json["topic"] = topic }
        let body = try await call("POST", "/api/talks/\(talkId)/token", bearer: session, json: json)
        return TalkToken(token: try string(body, "token"), role: try string(body, "role"))
    }

    /// The host's actions: `invite`, `audience`, `mute` (with muted) and `remove` (with ban).
    public func act(talkId: String, hostSession: String, action: String, identity: String, muted: Bool? = nil, ban: Bool? = nil) async throws {
        var json: [String: Any] = ["identity": identity]
        if let muted { json["muted"] = muted }
        if let ban { json["ban"] = ban }
        _ = try await call("POST", "/api/talks/\(talkId)/\(action)", bearer: hostSession, json: json)
    }

    private func string(_ body: [String: Any], _ key: String) throws -> String {
        guard let value = body[key] as? String, !value.isEmpty else {
            throw APIError(status: 200, message: "The server sent no \(key).")
        }
        return value
    }

    private func call(_ method: String, _ path: String, bearer: String? = nil, json: [String: Any]? = nil) async throws -> [String: Any] {
        var root = base.absoluteString
        while root.hasSuffix("/") { root.removeLast() }
        guard let url = URL(string: root + path) else {
            throw APIError(status: 0, message: "Not a valid address: \(root)\(path)")
        }
        let data = try json.map { try JSONSerialization.data(withJSONObject: $0, options: [.sortedKeys]) }
        let result: HTTPResult
        do {
            result = try await http.send(method, url, json: data, bearer: bearer)
        } catch {
            throw APIError(status: 0, message: "Cannot reach the server at \(root) (\(error.localizedDescription))")
        }
        let body = (try? JSONSerialization.jsonObject(with: result.body)) as? [String: Any] ?? [:]
        guard result.status == 200 else {
            let text = (body["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            throw APIError(status: result.status, message: text ?? "The server answered \(result.status)")
        }
        return body
    }
}
