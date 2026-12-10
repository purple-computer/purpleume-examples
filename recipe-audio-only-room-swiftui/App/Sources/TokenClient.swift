import Foundation
import AudioOnlyRoomCore

/// Asks the token server (server/) for a connection token. The API secret
/// stays on that server; the app only knows its address and a passcode.
actor TokenClient {
    private let endpoint: URL
    private let passcode: String
    private let request: TokenRequest

    init(endpoint: URL, passcode: String, room: String, name: String, sources: [String]? = nil) {
        self.endpoint = endpoint
        self.passcode = passcode
        self.request = TokenRequest(room: room, name: name, sources: sources)
    }

    /// The address from Info.plist (`TokenServer`, set from the build setting `TOKEN_SERVER`).
    static var configuredEndpoint: URL? {
        TokenServer.endpoint(Bundle.main.object(forInfoDictionaryKey: "TokenServer") as? String)
    }

    private var seat: String?

    /// A token for this room. Called once to join, and by the SDK when it
    /// needs a fresh one to reconnect (`tokenProvider`).
    func fetch() async throws -> String {
        var http = URLRequest(url: endpoint, timeoutInterval: 10)
        http.httpMethod = "POST"
        http.setValue("application/json", forHTTPHeaderField: "Content-Type")
        http.setValue("Bearer \(passcode)", forHTTPHeaderField: "Authorization")
        var body = request
        body.seat = seat
        http.httpBody = try body.json()

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: http)
        } catch {
            throw TokenFailure.unreachable
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let grant = try TokenReply.parse(status: status, body: data).get()
        if let next = grant.seat { seat = next }
        return grant.token
    }
}
