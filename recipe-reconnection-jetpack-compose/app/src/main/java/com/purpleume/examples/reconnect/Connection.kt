// What the app says while the SDK reconnects, when it is back, and when the
// call is over, apart from Compose so it can be tested.
package com.purpleume.examples.reconnect

import com.purpleume.rtc.DisconnectReason

/** The banner for one reconnect attempt. `Reconnecting` fires once per attempt. */
fun reconnectingText(attempt: Int, delayMs: Long): String =
    "Connection lost. Reconnecting, attempt $attempt (after $delayMs ms)..."

/**
 * The line when the call is back. `resumed`: the same session, nobody saw a
 * thing. Otherwise the SDK joined again as a new session and published your
 * camera and microphone again; the others saw you leave and come back.
 */
fun reconnectedText(resumed: Boolean): String =
    if (resumed) "Back in the call. The others did not notice."
    else "Back in the call as a new session. Your camera and microphone were published again."

/** The end screen: what to tell the person, and whether Rejoin makes sense. */
data class EndScreen(val title: String, val body: String, val canRejoin: Boolean, val networkTest: Boolean = false)

/** [errorReason] is `Disconnected.error?.reason`, the server's finer reason. */
fun endScreenFor(reason: DisconnectReason, errorReason: String? = null): EndScreen {
    if (errorReason == "spending_limit") return EndScreen("The call ended", "The account reached its monthly spending limit.", canRejoin = false)
    return when (reason) {
        DisconnectReason.CLIENT_INITIATED -> EndScreen("You left the call", "", canRejoin = true)
        DisconnectReason.RECONNECT_FAILED -> EndScreen(
            "Could not get back into the call",
            "The connection did not come back in time. Check the network, then rejoin.",
            canRejoin = true,
            networkTest = true,
        )
        DisconnectReason.UNAUTHORIZED -> EndScreen("Your access expired", "Sign in again to rejoin the call.", canRejoin = false)
        DisconnectReason.KICKED -> EndScreen("You were removed from the call", "", canRejoin = false)
        DisconnectReason.ROOM_CLOSED -> EndScreen("The call was closed", "", canRejoin = false)
        DisconnectReason.REPLACED -> EndScreen("You joined from another device", "This device left the call.", canRejoin = false)
        DisconnectReason.REGION_AT_CAPACITY, DisconnectReason.RATE_LIMITED ->
            EndScreen("The service is busy", "Wait a moment, then rejoin.", canRejoin = true)
        else -> EndScreen("The call ended", "Reason: ${reason.value}.", canRejoin = true)
    }
}
