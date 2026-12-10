// The server's HTTP with URLSession. StageCore's TalksAPI takes it through the
// HTTPClient protocol, so the tests can pass a fake instead.
import Foundation
import StageCore

struct URLSessionHTTP: HTTPClient {
    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult {
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = method
        request.httpBody = json
        if json != nil { request.setValue("application/json", forHTTPHeaderField: "content-type") }
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        return HTTPResult(status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: data)
    }
}
