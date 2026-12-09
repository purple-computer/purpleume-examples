// The request and response bodies of this server. An Android app that talks
// to it can use the same classes: put this file in a Gradle module that both
// depend on. Nothing in it is secret.
package example.tokens

import kotlinx.serialization.Serializable

@Serializable
data class LoginRequest(val name: String = "", val passcode: String = "")

@Serializable
data class LoginResponse(
    /** Send it as "Authorization: Bearer ..." to the token route. */
    val session: String,
    val identity: String,
    val name: String,
    val role: String,
    val rooms: List<String>,
)

@Serializable
data class TokenResponse(
    /** The connection token for Room.connect. */
    val token: String,
    val room: String,
    val identity: String,
    /** ISO 8601. Joining needs a token that has not expired; people in the room stay connected after it. */
    val expiresAt: String,
)

@Serializable
data class ErrorResponse(val error: String)
