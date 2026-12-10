// What VoiceCore's VoiceAPI needs from the phone: HTTP with URLSession, and
// the anonymous device id kept in UserDefaults.
import Foundation
import VoiceCore

struct URLSessionTransport: Transport {
    func post(_ url: URL, bearer: String?) async throws -> (status: Int, body: Data) {
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
    }
}

/// The device id the server handed out with the first match. A ban follows it.
struct UserDefaultsDevices: DeviceStore {
    func read() -> String? { UserDefaults.standard.string(forKey: "device") }
    func write(_ device: String) { UserDefaults.standard.set(device, forKey: "device") }
}
