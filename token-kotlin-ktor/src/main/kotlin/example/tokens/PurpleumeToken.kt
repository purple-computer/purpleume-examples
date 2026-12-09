// Signs a purpleUMe connection token on the JVM, with javax.crypto for the
// key derivation and java.security for Ed25519 (Java 15 and later). The steps
// and the order of the JSON members are those of the concepts docs and of the
// SDKs' test vectors.
package example.tokens

import java.security.KeyFactory
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** What the participant may do. A null member is left out of the token, which allows it. */
data class Grants(
    val publish: Boolean? = null,
    val subscribe: Boolean? = null,
    val sources: List<String>? = null,
    val message: Boolean? = null,
)

/** The members of the payload. Null or empty optional members are left out. */
data class Claims(
    val sub: String,
    val jti: String,
    val iat: Long,
    val nbf: Long,
    val exp: Long,
    val room: String,
    val region: String,
    val name: String? = null,
    val metadata: String? = null,
    val grants: Grants? = null,
    val moderation: Boolean? = null,
    val maxResolution: String? = null,
    val moderationMode: String? = null,
)

object PurpleumeToken {
    // pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
    private val secretRe = Regex("^pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}$")
    private val roomRe = Regex("^[A-Za-z0-9_.:-]{1,128}$")
    private val identityRe = Regex("^[A-Za-z0-9_.:@-]{1,128}$")
    private val random = SecureRandom()

    fun validRoom(s: String) = roomRe.matches(s)
    fun validIdentity(s: String) = identityRe.matches(s)

    /** Step 1: the API key id, which goes in the header (kid) and in iss. */
    fun keyIdFromSecret(secret: String?): String {
        val m = secretRe.matchEntire(secret ?: "")
            ?: throw IllegalArgumentException("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)")
        return "key_" + m.groupValues[1]
    }

    private fun hmac(key: ByteArray, message: String): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(message.toByteArray(Charsets.UTF_8))
        }

    fun keyMaterial(secret: String): ByteArray = hmac(secret.toByteArray(Charsets.UTF_8), "rtc-token-v1")

    /** Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed. */
    fun signingSeed(secret: String): ByteArray = hmac(keyMaterial(secret), "rtc-token-ed25519-v1")

    // An Ed25519 private key in PKCS#8 is this fixed prefix and the 32-byte seed (RFC 8410).
    private val pkcs8Prefix = byteArrayOf(
        0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
    )

    private fun sign(seed: ByteArray, data: ByteArray): ByteArray {
        val key = KeyFactory.getInstance("Ed25519").generatePrivate(PKCS8EncodedKeySpec(pkcs8Prefix + seed))
        return Signature.getInstance("Ed25519").run {
            initSign(key)
            update(data)
            sign()
        }
    }

    /**
     * Step 3: JSON written by hand, so that the bytes are the same in every language.
     * Short escapes for " \ \b \t \n \f \r; other control characters and U+2028,
     * U+2029 as a backslash, u and 4 lowercase hex digits; everything else as it is (UTF-8).
     */
    fun jsonString(s: String): String = buildString {
        append('"')
        for (c in s) {
            when {
                c == '"' -> append("\\\"")
                c == '\\' -> append("\\\\")
                c == '\b' -> append("\\b")
                c == '\t' -> append("\\t")
                c == '\n' -> append("\\n")
                c == '\u000C' -> append("\\f")
                c == '\r' -> append("\\r")
                c.code < 0x20 || c == ' ' || c == ' ' -> append("\\u%04x".format(c.code))
                else -> append(c)
            }
        }
        append('"')
    }

    /**
     * Members in this order, optional ones only when set:
     * iss aud sub jti iat nbf exp room region name metadata
     * grants{publish subscribe sources message} moderation maxResolution moderationMode
     */
    fun payloadJson(keyId: String, c: Claims): String {
        val parts = mutableListOf(
            "\"iss\":" + jsonString(keyId),
            "\"aud\":" + jsonString("rtc"),
            "\"sub\":" + jsonString(c.sub),
            "\"jti\":" + jsonString(c.jti),
            "\"iat\":" + c.iat,
            "\"nbf\":" + c.nbf,
            "\"exp\":" + c.exp,
            "\"room\":" + jsonString(c.room),
            "\"region\":" + jsonString(c.region),
        )
        if (!c.name.isNullOrEmpty()) parts += "\"name\":" + jsonString(c.name)
        if (!c.metadata.isNullOrEmpty()) parts += "\"metadata\":" + jsonString(c.metadata)
        c.grants?.let { g ->
            val gp = mutableListOf<String>()
            g.publish?.let { gp += "\"publish\":$it" }
            g.subscribe?.let { gp += "\"subscribe\":$it" }
            // An empty list is kept: it means nothing may be published.
            g.sources?.let { src -> gp += "\"sources\":[" + src.joinToString(",") { jsonString(it) } + "]" }
            g.message?.let { gp += "\"message\":$it" }
            parts += "\"grants\":{" + gp.joinToString(",") + "}"
        }
        c.moderation?.let { parts += "\"moderation\":$it" }
        if (!c.maxResolution.isNullOrEmpty()) parts += "\"maxResolution\":" + jsonString(c.maxResolution)
        if (!c.moderationMode.isNullOrEmpty()) parts += "\"moderationMode\":" + jsonString(c.moderationMode)
        return "{" + parts.joinToString(",") + "}"
    }

    fun headerJson(keyId: String) = "{\"alg\":\"EdDSA\",\"typ\":\"JWT\",\"kid\":" + jsonString(keyId) + "}"

    fun b64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    /** Step 4: base64url(header).base64url(payload), signed with Ed25519. */
    fun signClaims(secret: String, claims: Claims): String {
        val keyId = keyIdFromSecret(secret)
        val input = b64Url(headerJson(keyId).toByteArray(Charsets.UTF_8)) + "." +
            b64Url(payloadJson(keyId, claims).toByteArray(Charsets.UTF_8))
        return input + "." + b64Url(sign(signingSeed(secret), input.toByteArray(Charsets.US_ASCII)))
    }

    /** A random token id. */
    fun newJti(): String = ByteArray(16).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }
}
