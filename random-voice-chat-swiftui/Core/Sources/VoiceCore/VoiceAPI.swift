// The voice chat server in server/: matching, tokens, leaving and reports.
// The app sends no room, identity or nickname: the server decides them. The
// only thing the app keeps is the anonymous device id from the first answer.
//
// The HTTP and the storage of the device id are behind protocols: the app
// passes URLSession and UserDefaults, the tests pass fakes.
import Foundation

/// One POST with an empty body: the status and the body.
public protocol Transport: Sendable {
    func post(_ url: URL, bearer: String?) async throws -> (status: Int, body: Data)
}

/// Where the app keeps the anonymous device id the server gave it.
public protocol DeviceStore: Sendable {
    func read() -> String?
    func write(_ device: String)
}

/// An error the server answered with, in its own words. `status` 0: the server was not reached.
public struct APIError: Error, Equatable, CustomStringConvertible {
    public let status: Int
    public let message: String

    public init(status: Int, message: String) {
        self.status = status
        self.message = message
    }

    public var description: String { message }
}

public actor VoiceAPI {
    private let base: URL
    private let devices: DeviceStore
    private let transport: Transport

    public init(base: URL, devices: DeviceStore, transport: Transport) {
        self.base = base
        self.devices = devices
        self.transport = transport
    }

    private func post(_ path: String) async throws -> (Int, [String: Any]) {
        let answer: (status: Int, body: Data)
        do {
            answer = try await transport.post(base.appendingPathComponent(String(path.dropFirst())), bearer: devices.read())
        } catch {
            throw APIError(status: 0, message: "Cannot reach the voice chat server at \(base.absoluteString) (\(error.localizedDescription))")
        }
        let json = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any] ?? ["error": "The server answered \(answer.status)"]
        return (answer.status, json)
    }

    private func error(_ status: Int, _ json: [String: Any], _ fallback: String) -> APIError {
        APIError(status: status, message: json["error"] as? String ?? fallback)
    }

    /// Pairs you with someone, or keeps you waiting. The first answer carries a
    /// new device id: it is kept on the phone, so a ban follows the device,
    /// not the nickname.
    public func match() async throws -> MatchResult {
        let (status, json) = try await post("/api/match")
        if let device = json["device"] as? String, !device.isEmpty { devices.write(device) }
        if status == 403 { return MatchResult(status: "banned") }
        guard status == 200 else { throw error(status, json, "error \(status)") }
        return parseMatch(json)
    }

    /// A fresh token for the current match: the SDK's tokenProvider when it reconnects.
    public func token() async throws -> String {
        let (status, json) = try await post("/api/token")
        guard status == 200, let token = json["token"] as? String else { throw error(status, json, "no match") }
        return token
    }

    /// Out of the queue and out of the match, before Next or stopping.
    public func leave() async throws {
        _ = try await post("/api/leave")
    }

    /// Reports the stranger of the current match. The server knows who that is.
    public func report() async throws {
        let (status, json) = try await post("/api/report")
        guard status == 204 else { throw error(status, json, "not reported") }
    }
}
