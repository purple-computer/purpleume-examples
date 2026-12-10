// What the app says while the SDK reconnects, when it is back, and when the
// call is over, apart from SwiftUI and the SDK so it can be tested with
// `swift test`, on Linux too.
import Foundation

/// The banner for one reconnect attempt. `reconnecting` fires once per attempt.
public func reconnectingText(attempt: Int, delayMs: Int) -> String {
    "Connection lost. Reconnecting, attempt \(attempt) (after \(delayMs) ms)..."
}

/// The line when the call is back. `resumed`: the same session, nobody saw a
/// thing. Otherwise the SDK joined again as a new session and published your
/// camera and microphone again; the others saw you leave and come back.
public func reconnectedText(resumed: Bool) -> String {
    resumed
        ? "Back in the call. The others did not notice."
        : "Back in the call as a new session. Your camera and microphone were published again."
}

/// The end screen: what to tell the person, and whether Rejoin makes sense.
public struct EndScreen: Equatable, Sendable {
    public let title: String
    public let body: String
    public let canRejoin: Bool
    public let networkTest: Bool

    public init(_ title: String, _ body: String = "", canRejoin: Bool, networkTest: Bool = false) {
        self.title = title
        self.body = body
        self.canRejoin = canRejoin
        self.networkTest = networkTest
    }
}

/// `reason` is the raw value of the SDK's `DisconnectReason`; `errorReason` is
/// `error?.reason` of `disconnected`, the server's finer reason after a kick.
public func endScreen(reason: String, errorReason: String? = nil) -> EndScreen {
    switch errorReason {
    case "spending_limit": return EndScreen("The call ended", "The account reached its monthly spending limit.", canRejoin: false)
    case "free_allowance_exhausted": return EndScreen("The call ended", "The account used up its free allowance for this month.", canRejoin: false)
    case "banned": return EndScreen("You were removed from the call", "You cannot join this room again.", canRejoin: false)
    default: break
    }
    switch reason {
    case "client_initiated": return EndScreen("You left the call", canRejoin: true)
    case "reconnect_failed":
        return EndScreen("Could not get back into the call", "The connection did not come back in time. Check the network, then rejoin.",
                         canRejoin: true, networkTest: true)
    case "unauthorized": return EndScreen("Your access expired", "Sign in again to rejoin the call.", canRejoin: false)
    case "kicked": return EndScreen("You were removed from the call", canRejoin: false)
    case "room_closed": return EndScreen("The call was closed", canRejoin: false)
    case "replaced": return EndScreen("You joined from another device", "This device left the call.", canRejoin: false)
    case "region_at_capacity", "rate_limited": return EndScreen("The service is busy", "Wait a moment, then rejoin.", canRejoin: true)
    default: return EndScreen("The call ended", "Reason: \(reason).", canRejoin: true)
    }
}
