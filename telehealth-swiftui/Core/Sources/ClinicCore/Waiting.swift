// The waiting room's rules and the words of the visit, kept apart from the
// views so that the tests run them. The SDK's reasons and error codes come in
// as their raw strings (`DisconnectReason.rawValue`, `PurpleumeErrorCode.rawValue`).
import Foundation

/// How often the waiting room and the clinician's list ask the server, in seconds.
public let pollEverySeconds: Double = 3

/// After this long the waiting room stops asking and offers Keep waiting, in seconds.
public let giveUpAfterSeconds: Double = 60 * 60

/// The visit id in what the patient pasted: the id itself, or a message or a link that contains it.
public func visitIdIn(_ text: String) -> String? {
    let chars = Array(text.lowercased())
    let isHex: (Character) -> Bool = { $0.isASCII && $0.isHexDigit }
    let isWord: (Character) -> Bool = { $0.isLetter || $0.isNumber || $0 == "_" }
    var i = 0
    while i < chars.count {
        guard isHex(chars[i]), i == 0 || !isWord(chars[i - 1]) else { i += 1; continue }
        var j = i
        while j < chars.count, isHex(chars[j]) { j += 1 }
        // Exactly 24 hex digits, not glued to other letters or digits.
        if j - i == 24, j == chars.count || !isWord(chars[j]) { return String(chars[i..<j]) }
        i = j
    }
    return nil
}

/// Whether the waiting room should ask again, `waited` seconds after it started.
public func keepPolling(waited: Double) -> Bool {
    waited < giveUpAfterSeconds
}

/// "just now", "1 min", "12 min", "1 h 5 min": how long someone has waited.
public func waitedFor(milliseconds ms: Int64) -> String {
    let minutes = ms / 60_000
    if minutes < 1 { return "just now" }
    if minutes < 60 { return "\(minutes) min" }
    let m = minutes % 60
    return m == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(m) min"
}

/// What the clinician's list says about a visit. `now` in milliseconds since 1970.
public func visitLine(_ v: Visit, now: Int64) -> String {
    switch v.status {
    case .open: return "Nobody yet"
    case .waiting: return "Waiting \(waitedFor(milliseconds: now - (v.waitingSince ?? now)))"
    case .admitted: return "Admitted"
    case .ended: return "Ended"
    }
}

/// A failed connect or publish, in a sentence.
public func describeError(code: String, message: String?) -> String {
    switch code {
    case "device_permission_denied": return "Allow the camera and the microphone for this app in Settings."
    case "device_not_found": return "No camera on this device. The other person can still hear you."
    case "limit_exceeded": return "A limit of the plan stopped this."
    default:
        let text = message ?? ""
        return text.isEmpty ? code : "\(code): \(text)"
    }
}

/// Why the visit ended for you, in a sentence.
public func describeLeft(reason: String, errorReason: String?) -> String {
    if errorReason == "spending_limit" { return "The visit ended: the account reached its monthly spending limit." }
    switch reason {
    case "room_closed": return "The visit has ended."
    case "client_initiated": return "You left the visit."
    case "reconnect_failed": return "The connection was lost."
    case "replaced": return "You joined this visit from another device."
    default: return "Left the visit: \(reason)"
    }
}
