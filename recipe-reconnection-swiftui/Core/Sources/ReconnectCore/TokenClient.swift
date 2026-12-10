// Asks the token server (server/) for a connection token. The API key secret
// stays on the server; the app sends the passcode, the room and a name.
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct TokenError: Error, Equatable, CustomStringConvertible {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var description: String { message }
}

/// Fetches tokens for one room. Keeps the seat of the first answer, so a fresh
/// token for a reconnection is for the same participant.
public actor TokenClient {
    /// POSTs a JSON body with `Authorization: Bearer <passcode>`; answers the status and the body.
    public typealias Post = @Sendable (_ url: URL, _ passcode: String, _ body: Data) async throws -> (status: Int, body: Data)

    private let server: String
    private let passcode: String
    private let room: String
    private let name: String
    private let post: Post
    private var seat: String?

    public init(server: String, passcode: String, room: String, name: String, post: @escaping Post = TokenClient.urlSessionPost) {
        self.server = server
        self.passcode = passcode
        self.room = room
        self.name = name
        self.post = post
    }

    private struct Request: Encodable {
        let room: String
        let name: String
        let seat: String?
    }

    /// Pass this as `tokenProvider` too: the SDK calls it when it needs a fresh token.
    public func fetch() async throws -> String {
        let base = server.hasSuffix("/") ? String(server.dropLast()) : server
        guard let url = URL(string: base + "/api/token"), url.scheme == "http" || url.scheme == "https" else {
            throw TokenError("The token server address is not a URL: \(server)")
        }
        let body = try JSONEncoder().encode(Request(room: room, name: name, seat: seat))
        let answer: (status: Int, body: Data)
        do {
            answer = try await post(url, passcode, body)
        } catch {
            throw TokenError("Cannot reach the token server at \(server) (\(error.localizedDescription))")
        }
        let (token, newSeat) = try readTokenAnswer(status: answer.status, body: answer.body)
        seat = newSeat
        return token
    }

    /// The default `Post`: URLSession, ten seconds.
    public static let urlSessionPost: Post = { url, passcode, body in
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue("Bearer \(passcode)", forHTTPHeaderField: "authorization")
        request.httpBody = body
        return try await withCheckedThrowingContinuation { continuation in
            URLSession.shared.dataTask(with: request) { data, response, error in
                if let error = error {
                    continuation.resume(throwing: error)
                } else {
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    continuation.resume(returning: (status, data ?? Data()))
                }
            }.resume()
        }
    }
}

/// The token and the seat from the server's answer, or a `TokenError` with the server's words.
public func readTokenAnswer(status: Int, body: Data) throws -> (token: String, seat: String) {
    let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
    if status != 200 {
        let error = json["error"] as? String ?? ""
        throw TokenError("Token server: \(error.isEmpty ? "HTTP \(status)" : error)")
    }
    guard let token = json["token"] as? String, !token.isEmpty,
          let seat = json["seat"] as? String, !seat.isEmpty else {
        throw TokenError("Token server: unexpected answer")
    }
    return (token, seat)
}
