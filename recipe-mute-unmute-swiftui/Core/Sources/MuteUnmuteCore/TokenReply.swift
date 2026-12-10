import Foundation

// The token server's request and answer, and what can go wrong, without
// URLSession: the app sends the bytes, this file builds and reads them.

/// The address of `POST /api/token`, from the app's `TokenServer` setting.
public enum TokenServer {
    /// The token server on the same Mac, as the iOS Simulator sees it.
    public static let fallback = "http://127.0.0.1:3001"

    /// `<base>/api/token`, or nil when the setting is not an http(s) address.
    public static func endpoint(_ configured: String?) -> URL? {
        var base = (configured ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if base.isEmpty { base = fallback }
        while base.hasSuffix("/") { base.removeLast() }
        guard let url = URL(string: base + "/api/token"),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              url.host != nil else { return nil }
        return url
    }
}

/// Room names the token server accepts: 3 to 64 lowercase letters, digits and
/// dashes, starting with a letter or a digit.
public enum RoomName {
    public static func normalize(_ text: String) -> String? {
        let name = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard (3...64).contains(name.count), let first = name.unicodeScalars.first else { return nil }
        func ok(_ c: Unicode.Scalar) -> Bool { ("a"..."z").contains(c) || ("0"..."9").contains(c) }
        guard ok(first), name.unicodeScalars.allSatisfy({ ok($0) || $0 == "-" }) else { return nil }
        return name
    }
}

/// The JSON body of `POST /api/token`. `seat` is sent back when the SDK asks
/// for a fresh token, so a reconnection stays the same participant.
public struct TokenRequest: Encodable, Equatable, Sendable {
    public var room: String
    public var name: String
    public var sources: [String]?
    public var seat: String?

    public init(room: String, name: String, sources: [String]? = nil, seat: String? = nil) {
        self.room = room
        self.name = name
        self.sources = sources
        self.seat = seat
    }

    public func json() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return try encoder.encode(self)
    }
}

/// A successful answer: `{"token": "...", "seat": "...", "host": true | false}`.
public struct TokenGrant: Decodable, Equatable, Sendable {
    public let token: String
    public let seat: String?
    /// True when the passcode was HOST_PASSCODE: this person may mute others.
    public var host: Bool? = nil
}

/// Why there is no token, in words for the screen.
public enum TokenFailure: Error, Equatable, Sendable {
    case unreachable
    case wrongPasscode
    case rejected(String)
    case serverError(Int)
    case badReply

    public var message: String {
        switch self {
        case .unreachable: return "Cannot reach the token server. Is `npm run dev` running in server/?"
        case .wrongPasscode: return "Wrong passcode."
        case .rejected(let why): return why
        case .serverError(let status): return "The token server answered \(status). See its log."
        case .badReply: return "The token server sent an answer this app cannot read."
        }
    }
}

public enum TokenReply {
    /// Reads the status and body of the token server's answer.
    public static func parse(status: Int, body: Data) -> Result<TokenGrant, TokenFailure> {
        switch status {
        case 200:
            guard let grant = try? JSONDecoder().decode(TokenGrant.self, from: body), !grant.token.isEmpty else {
                return .failure(.badReply)
            }
            return .success(grant)
        case 401:
            return .failure(.wrongPasscode)
        case 400, 403:
            struct Problem: Decodable { let error: String }
            let why = (try? JSONDecoder().decode(Problem.self, from: body))?.error ?? "The token server refused the request."
            return .failure(.rejected(why))
        default:
            return .failure(.serverError(status))
        }
    }
}
