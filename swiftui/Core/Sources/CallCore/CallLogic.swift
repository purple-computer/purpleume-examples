// The parts of the call screen that do not need a room: which room names the
// server accepts, the order of the tiles, the grid, and what to say when the
// call ends. The SDK's reasons and error codes come in as their raw strings
// (`DisconnectReason.rawValue`, `PurpleumeErrorCode.rawValue`), so this file
// needs no SDK and the tests run anywhere.
import Foundation

/// The same rule as the server (server/lib/app.ts): letters, digits, - and _, up to 64.
public func isValidRoomName(_ name: String) -> Bool {
    guard (1...64).contains(name.count) else { return false }
    return name.unicodeScalars.allSatisfy { scalar in
        scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || scalar == "-" || scalar == "_")
    }
}

/// The order of the remote tiles: whoever was there first stays first, so a
/// tile does not jump when someone else joins. Newcomers go last, sorted.
public func arrivalOrder(previous: [String], present: some Collection<String>) -> [String] {
    let here = Set(present)
    let kept = previous.filter { here.contains($0) }
    let keptSet = Set(kept)
    return kept + present.filter { !keptSet.contains($0) }.sorted()
}

/// One column for two people (each half of the screen), two for more.
public func gridColumns(tiles: Int) -> Int {
    tiles <= 2 ? 1 : 2
}

/// What to say when the room ends for you, or nil when you left yourself.
/// - Parameters:
///   - reason: `DisconnectReason.rawValue` of the `disconnected` event.
///   - errorReason: `PurpleumeError.reason` of that event, when the server sent one.
public func endedMessage(reason: String, errorReason: String?) -> String? {
    if errorReason == "spending_limit" { return "The account reached its monthly spending limit." }
    switch reason {
    case "client_initiated": return nil
    case "kicked": return "You were removed from the call."
    case "room_closed": return "The call was closed."
    default: return "The call ended: \(reason)"
    }
}

/// Words for a failed connect or publish, from `PurpleumeErrorCode.rawValue` and the message.
public func failureMessage(code: String, message: String?) -> String {
    switch code {
    case "device_permission_denied":
        return "Allow the camera and the microphone for the app in Settings."
    case "device_not_found":
        return "No camera here (the iOS Simulator has none). The others still hear you."
    case "unauthorized":
        return "unauthorized: check the API key secret of the token server."
    default:
        let text = message ?? ""
        return text.isEmpty ? code : "\(code): \(text)"
    }
}
