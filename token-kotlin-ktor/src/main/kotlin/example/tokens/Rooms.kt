// The settings, who may enter which room with which grants, and the sign-in
// sessions. Application.kt only does HTTP.
package example.tokens

import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap

/** Settings from the environment. */
data class Settings(
    /** PURPLEUME_API_SECRET (pum_sk_...). Stays on the server. */
    val apiSecret: String = "",
    /** HOST_PASSCODE: signs in as a host. A stand-in for your sign-in. */
    val hostPasscode: String = "",
    /** VIEWER_PASSCODE: signs in as a viewer. Empty turns viewers off. */
    val viewerPasscode: String = "",
    /** ROOMS: the rooms of this app. */
    val rooms: List<String> = listOf("lobby"),
    /** TOKEN_MODE: local (sign here) or rest (POST /v1/tokens). */
    val tokenMode: String = "local",
    val port: Int = 8080,
) {
    /** What is missing, or null when the server can issue tokens. */
    val problem: String?
        get() = when {
            runCatching { PurpleumeToken.keyIdFromSecret(apiSecret) }.isFailure -> "Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)"
            hostPasscode.length < 12 -> "Set HOST_PASSCODE to 12 characters or more"
            viewerPasscode.isNotEmpty() && viewerPasscode.length < 12 -> "Set VIEWER_PASSCODE to 12 characters or more, or leave it empty"
            tokenMode != "local" && tokenMode != "rest" -> "Set TOKEN_MODE to local or rest"
            else -> null
        }

    companion object {
        fun fromEnv(env: Map<String, String>) = Settings(
            apiSecret = env["PURPLEUME_API_SECRET"].orEmpty(),
            hostPasscode = env["HOST_PASSCODE"].orEmpty(),
            viewerPasscode = env["VIEWER_PASSCODE"].orEmpty(),
            rooms = env["ROOMS"]?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() }?.ifEmpty { null } ?: listOf("lobby"),
            tokenMode = env["TOKEN_MODE"]?.ifBlank { null } ?: "local",
            port = env["PORT"]?.toIntOrNull() ?: 8080,
        )
    }
}

/** A signed-in user of the app. The identity is the one in their tokens. */
data class User(val identity: String, val name: String, val role: String, val expiresAt: Instant)

object RoomTokens {
    // purpleume:excerpt start
    /** Seconds a token can be used to join. People already in the call stay connected after that. */
    const val TTL_SECONDS = 600L

    /**
     * What each role may do. Written out in full: anything left out of grants
     * is allowed. The test page has no chat, so nobody gets the message grant.
     */
    val roleGrants = mapOf(
        "host" to Grants(publish = true, subscribe = true, sources = listOf("camera", "microphone", "screen"), message = false),
        "viewer" to Grants(publish = false, subscribe = true, sources = emptyList(), message = false),
    )

    /** Which room: only the rooms of this app. Look up the user's membership in your database here. */
    fun mayEnter(user: User, room: String, settings: Settings): Boolean =
        user.role in roleGrants && room in settings.rooms && PurpleumeToken.validRoom(room)

    /** A token for the signed-in user. Identity, name and grants come from the session, never from the request. */
    suspend fun issueFor(user: User, room: String, issuer: TokenIssuer): TokenResponse {
        val issued = issuer.issue(
            TokenSpec(room = room, identity = user.identity, name = user.name, ttlSeconds = TTL_SECONDS, grants = roleGrants.getValue(user.role)),
        )
        return TokenResponse(token = issued.token, room = room, identity = user.identity, expiresAt = issued.expiresAt.toString())
    }
    // purpleume:excerpt end
}

/**
 * Sign-in sessions in memory: a random bearer token per sign-in, for 8 hours.
 * A stand-in for your own sign-in; keep sessions in your database or use
 * signed tokens when you run more than one instance.
 */
class Sessions(private val now: () -> Instant = Instant::now) {
    private val random = SecureRandom()
    private val byToken = ConcurrentHashMap<String, User>()

    fun signIn(name: String, role: String): Pair<String, User> {
        val bytes = ByteArray(32).also { random.nextBytes(it) }
        val session = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        // The identity is not derived from the session: others in the room see it.
        val identity = "user-" + ByteArray(6).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
        val user = User(identity, name, role, now().plus(Duration.ofHours(8)))
        byToken.values.removeIf { it.expiresAt < now() }
        byToken[session] = user
        return session to user
    }

    fun find(session: String): User? = byToken[session]?.takeIf { it.expiresAt > now() }

    fun signOut(session: String) {
        byToken.remove(session)
    }
}

/** The role a passcode gives, compared in constant time; null when it matches none. */
fun roleFor(passcode: String, settings: Settings): String? {
    fun same(a: String, b: String) = MessageDigest.isEqual(sha256(a), sha256(b))
    return when {
        same(passcode, settings.hostPasscode) -> "host"
        settings.viewerPasscode.isNotEmpty() && same(passcode, settings.viewerPasscode) -> "viewer"
        else -> null
    }
}

// Hashing first makes both sides the same length.
private fun sha256(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8))
