import Foundation
import MuteUnmuteCore

/// Talks to the token server (server/): tokens for joining, and `/api/mute`
/// for a host. The API secret stays on that server.
actor TokenClient {
    private let base: URL
    private let passcode: String
    private let request: TokenRequest
    private var seat: String?
    /// What the last token answer said: HOST_PASSCODE makes a host.
    private(set) var isHost = false

    init(endpoint: URL, passcode: String, room: String, name: String) {
        self.base = endpoint.deletingLastPathComponent() // .../api
        self.passcode = passcode
        self.request = TokenRequest(room: room, name: name)
    }

    /// The address from Info.plist (`TokenServer`, set from the build setting `TOKEN_SERVER`).
    static var configuredEndpoint: URL? {
        TokenServer.endpoint(Bundle.main.object(forInfoDictionaryKey: "TokenServer") as? String)
    }

    /// A token for this room. Called once to join, and by the SDK when it
    /// needs a fresh one to reconnect (`tokenProvider`).
    func fetch() async throws -> String {
        var body = request
        body.seat = seat
        let (status, data) = try await post("token", body: try body.json())
        let grant = try TokenReply.parse(status: status, body: data).get()
        if let next = grant.seat { seat = next }
        isHost = grant.host ?? false
        return grant.token
    }

    /// Host only: the server checks the host passcode and calls the REST API
    /// (`participants.mute`). The room's `trackMuted` event shows the result.
    func mute(_ identity: String, _ source: Source, muted: Bool) async throws {
        let (status, data) = try await post("mute", body: try MuteRequest(room: request.room, identity: identity, source: source, muted: muted).json())
        if status == 204 || status == 200 { return }
        if case .failure(let failure) = TokenReply.parse(status: status, body: data) { throw failure }
    }

    private func post(_ path: String, body: Data) async throws -> (Int, Data) {
        var http = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: 10)
        http.httpMethod = "POST"
        http.setValue("application/json", forHTTPHeaderField: "Content-Type")
        http.setValue("Bearer \(passcode)", forHTTPHeaderField: "Authorization")
        http.httpBody = body
        do {
            let (data, response) = try await URLSession.shared.data(for: http)
            return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
        } catch {
            throw TokenFailure.unreachable
        }
    }
}
