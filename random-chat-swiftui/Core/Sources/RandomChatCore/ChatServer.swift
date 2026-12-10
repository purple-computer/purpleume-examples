// The random chat server's routes, as the app calls them (server/lib/app.ts).
// The server tells visitors apart by a random key it hands out once; the app
// keeps it and sends it as `Authorization: Bearer <key>`. The app never sends
// a room or an identity, and nothing about the person it reports: the server
// knows who that is from the match.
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

/// One POST with an empty JSON body.
public protocol HTTPClient: Sendable {
    func post(_ url: URL, bearer: String?) async throws -> HTTPResult
}

/// What /api/match answered.
public enum MatchAnswer: Equatable, Sendable {
    /// Nobody else is searching yet: ask again in a second.
    case waiting
    /// Paired: a token for the new room of the two.
    case matched(token: String)
    /// Reported or flagged: out of matching for a day.
    case banned
    /// Too many requests: wait a few seconds and ask again.
    case slow
}

/// A refusal or a failure of the server, with the words to show.
public struct ServerError: Error, Equatable, CustomStringConvertible {
    public let message: String
    public let status: Int?

    public init(_ message: String, status: Int? = nil) {
        self.message = message
        self.status = status
    }

    public var description: String { message }
}

/// An actor: the model and the SDK's token provider call it from different tasks.
public actor ChatServer {
    private let base: URL
    private let http: HTTPClient
    private var key: String?

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    /// Joins the queue, or answers with a token once someone is paired with us.
    public func match() async throws -> MatchAnswer {
        try await ensureKey()
        let res = try await post("/api/match")
        switch res.status {
        case 403: return .banned
        case 429: return .slow
        case 200:
            let b = body(res)
            if b["status"] as? String == "matched", let token = b["token"] as? String, !token.isEmpty {
                return .matched(token: token)
            }
            return .waiting
        default:
            throw fail(res)
        }
    }

    /// A fresh token for the current match, for the SDK's tokenProvider.
    public func token() async throws -> String {
        let res = try await post("/api/token")
        guard res.status == 200, let token = body(res)["token"] as? String, !token.isEmpty else { throw fail(res) }
        return token
    }

    /// Out of the queue and out of the current match.
    public func leave() async throws {
        guard key != nil else { return }
        _ = try await post("/api/leave")
    }

    /// Reports the person we are paired with. True when it went through.
    public func report() async throws -> Bool {
        try await post("/api/report").status == 204
    }

    /// Gets a visitor key once, the first time the app needs one.
    private func ensureKey() async throws {
        if key != nil { return }
        let res = try await post("/api/visitor")
        guard res.status == 200, let key = body(res)["key"] as? String, !key.isEmpty else { throw fail(res) }
        self.key = key
    }

    private func post(_ path: String) async throws -> HTTPResult {
        do {
            return try await http.post(base.appendingPathComponent(String(path.dropFirst())), bearer: key)
        } catch {
            throw ServerError("Cannot reach the server at \(base.absoluteString) (\(error.localizedDescription))")
        }
    }

    private func body(_ res: HTTPResult) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: res.body)) as? [String: Any] ?? [:]
    }

    private func fail(_ res: HTTPResult) -> ServerError {
        let text = (body(res)["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return ServerError(text ?? "The server answered \(res.status).", status: res.status)
    }
}
