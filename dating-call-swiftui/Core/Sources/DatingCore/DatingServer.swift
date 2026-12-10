// The dating call server's routes, as the app calls them (server/lib/app.ts).
// The app keeps the session the server signs at sign-in and sends it as
// `Authorization: Bearer <session>`. It sends a call's id and nothing else:
// the server decides who may call whom, the room, and the identity.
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

public struct User: Equatable, Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// A call, from your side, as the server sees it.
public struct CallInfo: Equatable, Sendable {
    /// Also the name of the call's room.
    public let id: String
    /// `ringing`, `active` or `ended`.
    public let state: String
    /// Why it ended: `canceled`, `declined`, `missed`, `hung_up`, `lost`, `reported` or `moderation`.
    public let reason: String?
    public let incoming: Bool
    public let peer: User
    public let endedByMe: Bool

    public init(id: String, state: String, reason: String?, incoming: Bool, peer: User, endedByMe: Bool) {
        self.id = id
        self.state = state
        self.reason = reason
        self.incoming = incoming
        self.peer = peer
        self.endedByMe = endedByMe
    }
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

/// The server's routes. An actor: the SDK's token provider may call
/// `token(id:)` from any task.
public actor DatingServer {
    private let base: URL
    private let http: HTTPClient
    private var session: String?

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    /// The stand-in sign-in: be Alex or Sam. Returns you and your matches.
    public func signIn(user: String) async throws -> (me: User, matches: [User]) {
        let b = try await send("POST", "/api/sign-in", ["user": user])
        guard let session = b["session"] as? String, let me = Self.user(b["user"]) else {
            throw ServerError("The server sent no session.")
        }
        self.session = session
        let matches = (b["matches"] as? [Any] ?? []).compactMap(Self.user)
        return (me, matches)
    }

    /// Your latest call, and a note to the server that you are still here.
    public func poll() async throws -> CallInfo? { Self.call(try await send("GET", "/api/call", nil)) }

    /// Rings one of your matches.
    public func call(to: String) async throws -> CallInfo? { Self.call(try await send("POST", "/api/call", ["to": to])) }

    public func accept(id: String) async throws -> CallInfo? { Self.call(try await send("POST", "/api/call/accept", ["id": id])) }

    /// Cancel, decline or hang up: the server picks which from the call's state.
    public func end(id: String) async throws -> CallInfo? { Self.call(try await send("POST", "/api/call/end", ["id": id])) }

    /// A token for the room of an answered call: to join, and for the SDK's tokenProvider.
    public func token(id: String) async throws -> String {
        guard let token = try await send("POST", "/api/token", ["id": id])["token"] as? String, !token.isEmpty else {
            throw ServerError("The server sent no token.")
        }
        return token
    }

    /// Reports the other person in the call. The server removes them.
    public func report(id: String) async throws {
        _ = try await send("POST", "/api/report", ["id": id])
    }

    private func send(_ method: String, _ path: String, _ json: [String: String]?) async throws -> [String: Any] {
        let url = base.appendingPathComponent(String(path.dropFirst()))
        let data = method == "GET" ? nil : try JSONSerialization.data(withJSONObject: json ?? [:])
        let result: HTTPResult
        do {
            result = try await http.send(method, url, json: data, bearer: session)
        } catch {
            throw ServerError("Cannot reach the server at \(base.absoluteString) (\(error.localizedDescription))")
        }
        if result.status == 204 { return [:] }
        let body = (try? JSONSerialization.jsonObject(with: result.body)) as? [String: Any] ?? [:]
        guard result.status == 200 else {
            let text = (body["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            throw ServerError(text ?? "The server answered \(result.status).", status: result.status)
        }
        return body
    }

    private static func user(_ value: Any?) -> User? {
        guard let j = value as? [String: Any], let id = j["id"] as? String, let name = j["name"] as? String else { return nil }
        return User(id: id, name: name)
    }

    private static func call(_ body: [String: Any]) -> CallInfo? {
        guard let j = body["call"] as? [String: Any], let id = j["id"] as? String, let state = j["state"] as? String,
              let peer = user(j["peer"]) else { return nil }
        return CallInfo(
            id: id,
            state: state,
            reason: j["reason"] as? String,
            incoming: j["direction"] as? String == "incoming",
            peer: peer,
            endedByMe: j["endedByMe"] as? Bool ?? false
        )
    }
}
