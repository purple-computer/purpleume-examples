// The token server's routes, as the app calls them (server/lib/app.ts). The
// app signs in with the passcode and a name, keeps the session the server
// seals, and asks for a token for a room with it. The API key secret stays on
// the server; the identity in the token comes from the session, not the app.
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

/// A refusal or a failure of the token server, with the words to show.
public struct TokenServerError: Error, Equatable, CustomStringConvertible {
    public let message: String
    public let status: Int?

    public init(_ message: String, status: Int? = nil) {
        self.message = message
        self.status = status
    }

    public var description: String { message }
}

/// Signs in once, then hands out tokens. An actor: the SDK's token provider
/// may call `token(room:)` from any task.
public actor TokenServer {
    private let base: URL
    private let http: HTTPClient
    private var session: String?

    public init(base: URL, http: HTTPClient) {
        self.base = base
        self.http = http
    }

    /// Signs in with the passcode and a display name.
    public func signIn(passcode: String, name: String) async throws {
        let body = try await post("/api/sign-in", ["passcode": passcode, "name": name], bearer: nil)
        guard let session = body["session"] as? String, !session.isEmpty else {
            throw TokenServerError("The server sent no session.")
        }
        self.session = session
    }

    /// A connection token for `room`. Also the SDK's tokenProvider when it reconnects.
    public func token(room: String) async throws -> String {
        guard let session else { throw TokenServerError("Sign in first.", status: 401) }
        let body = try await post("/api/token", ["room": room], bearer: session)
        guard let token = body["token"] as? String, !token.isEmpty else {
            throw TokenServerError("The server sent no token.")
        }
        return token
    }

    private func post(_ path: String, _ json: [String: String], bearer: String?) async throws -> [String: Any] {
        let url = base.appendingPathComponent(String(path.dropFirst()))
        let data = try JSONSerialization.data(withJSONObject: json)
        let result: HTTPResult
        do {
            result = try await http.post(url, json: data, bearer: bearer)
        } catch {
            throw TokenServerError("Cannot reach the token server at \(base.absoluteString) (\(error.localizedDescription))")
        }
        let body = (try? JSONSerialization.jsonObject(with: result.body)) as? [String: Any] ?? [:]
        guard result.status == 200 else {
            let text = (body["error"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            throw TokenServerError(text ?? "The token server answered \(result.status).", status: result.status)
        }
        return body
    }
}
