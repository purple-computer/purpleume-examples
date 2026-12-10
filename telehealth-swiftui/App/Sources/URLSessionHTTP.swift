// The clinic server's HTTP with URLSession. ClinicCore's ClinicAPI takes it
// through the HTTPClient protocol, so the tests can pass a fake instead.
import ClinicCore
import Foundation

struct URLSessionHTTP: HTTPClient {
    func send(_ method: String, _ url: URL, json: Data?, bearer: String?) async throws -> HTTPResult {
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let json {
            request.httpBody = json
            request.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        if let bearer { request.setValue("Bearer \(bearer)", forHTTPHeaderField: "authorization") }
        let (data, response) = try await URLSession.shared.data(for: request)
        return HTTPResult(status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: data)
    }
}
