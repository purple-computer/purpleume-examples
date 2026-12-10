// The meeting server's HTTP with URLSession. MeetingCore's MeetingAPI takes it
// through the HTTPClient protocol, so the tests can pass a fake instead.
import MeetingCore
import Foundation

struct URLSessionHTTP: HTTPClient {
    func post(_ url: URL, json: Data, bearer: String?) async throws -> HTTPResult {
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.httpBody = json
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        return HTTPResult(status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: data)
    }
}
