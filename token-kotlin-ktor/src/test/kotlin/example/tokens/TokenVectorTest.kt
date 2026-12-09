package example.tokens

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** The signer against the test vectors of the purpleUMe SDKs, byte for byte. */
class TokenVectorTest {
    private fun vectors(file: String): List<JsonObject> {
        val text = javaClass.getResource("/$file")!!.readText(Charsets.UTF_8)
        return Json.parseToJsonElement(text).jsonObject["vectors"]!!.jsonArray.map { it.jsonObject }
    }

    private fun JsonObject.str(key: String) = this[key]?.jsonPrimitive?.content

    private fun claimsOf(c: JsonObject) = Claims(
        sub = c.str("sub")!!,
        jti = c.str("jti")!!,
        iat = c["iat"]!!.jsonPrimitive.long,
        nbf = c["nbf"]!!.jsonPrimitive.long,
        exp = c["exp"]!!.jsonPrimitive.long,
        room = c.str("room")!!,
        region = c.str("region")!!,
        name = c.str("name"),
        metadata = c.str("metadata"),
        grants = (c["grants"] as JsonObject?)?.let { g ->
            Grants(
                publish = g["publish"]?.jsonPrimitive?.boolean,
                subscribe = g["subscribe"]?.jsonPrimitive?.boolean,
                sources = (g["sources"] as JsonArray?)?.map { it.jsonPrimitive.content },
                message = g["message"]?.jsonPrimitive?.boolean,
            )
        },
        moderation = c["moderation"]?.jsonPrimitive?.boolean,
        maxResolution = c.str("maxResolution"),
        moderationMode = c.str("moderationMode"),
    )

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test
    fun `the vectors of the SDKs`() {
        val all = vectors("token_vectors.json")
        assertTrue(all.size >= 8)
        for (v in all) {
            val name = v.str("name")
            val secret = v.str("secret")!!
            val claims = v["claims"]!!.jsonObject
            assertEquals(v.str("keyMaterialHex"), hex(PurpleumeToken.keyMaterial(secret)), "$name: key material")
            assertEquals(v.str("ed25519SeedHex"), hex(PurpleumeToken.signingSeed(secret)), "$name: seed")
            val keyId = PurpleumeToken.keyIdFromSecret(secret)
            assertEquals(claims.str("iss"), keyId, "$name: key id")
            assertEquals(v.str("headerJson"), PurpleumeToken.headerJson(keyId), "$name: header")
            assertEquals(v.str("payloadJson"), PurpleumeToken.payloadJson(keyId, claimsOf(claims)), "$name: payload")
            assertEquals(v.str("token"), PurpleumeToken.signClaims(secret, claimsOf(claims)), "$name: token")
        }
    }

    @Test
    fun `JSON escaping corners`() {
        for (v in vectors("extra_token_vectors.json")) {
            val secret = v.str("secret")!!
            val claims = claimsOf(v["claims"]!!.jsonObject)
            assertEquals(v.str("payloadJson"), PurpleumeToken.payloadJson(PurpleumeToken.keyIdFromSecret(secret), claims), v.str("name"))
            assertEquals(v.str("token"), PurpleumeToken.signClaims(secret, claims), v.str("name"))
        }
    }

    @Test
    fun `secrets that are not API key secrets`() {
        for (s in listOf("", "sk_live_123", "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_short", "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8\n")) {
            assertFailsWith<IllegalArgumentException>(s) { PurpleumeToken.keyIdFromSecret(s) }
        }
    }
}
