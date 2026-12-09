// Two ways to get a connection token without a purpleUMe SDK: sign it here
// (TOKEN_MODE=local, no network) or ask the REST API (TOKEN_MODE=rest).
package example.tokens

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.time.Instant

/** What one token is for. The route fills it in from the session, never from the request. */
data class TokenSpec(
    val room: String,
    val identity: String,
    val name: String,
    val ttlSeconds: Long,
    val grants: Grants,
)

data class IssuedToken(val token: String, val expiresAt: Instant)

/** A refusal of POST /v1/tokens, with purpleUMe's error code. */
class PurpleumeApiException(val status: Int, val code: String, message: String) : Exception(message)

fun interface TokenIssuer {
    suspend fun issue(spec: TokenSpec): IssuedToken
}

/** Signs the token on this server: no request to purpleUMe. Without a region the token is for global. */
class LocalTokenIssuer(private val secret: String, private val now: () -> Instant = Instant::now) : TokenIssuer {
    override suspend fun issue(spec: TokenSpec): IssuedToken {
        val iat = now().epochSecond
        val token = PurpleumeToken.signClaims(
            secret,
            Claims(
                sub = spec.identity,
                jti = PurpleumeToken.newJti(),
                iat = iat,
                nbf = iat,
                exp = iat + spec.ttlSeconds,
                room = spec.room,
                region = "global",
                name = spec.name,
                grants = spec.grants,
            ),
        )
        return IssuedToken(token, Instant.ofEpochSecond(iat + spec.ttlSeconds))
    }
}

@Serializable
private data class RestGrants(val publish: Boolean?, val subscribe: Boolean?, val sources: List<String>?, val message: Boolean?)

@Serializable
private data class RestTokenRequest(val room: String, val identity: String, val name: String, val ttl: Long, val grants: RestGrants)

@Serializable
private data class RestTokenResponse(val token: String, val expiresAt: String)

@Serializable
private data class RestError(val error: Detail) {
    @Serializable
    data class Detail(val code: String, val message: String)
}

/**
 * Asks purpleUMe to sign the token: POST /v1/tokens with the API key secret
 * as Bearer. The server fills in the project's default region. One client
 * for the life of the server, with a timeout, so a slow answer does not hold
 * the app's join screen.
 */
class RestTokenIssuer(
    private val secret: String,
    private val client: HttpClient = defaultClient(),
    private val baseUrl: String = "https://api.purpleume.com",
) : TokenIssuer {
    override suspend fun issue(spec: TokenSpec): IssuedToken {
        val g = spec.grants
        val res = client.post("$baseUrl/v1/tokens") {
            bearerAuth(secret)
            contentType(ContentType.Application.Json)
            setBody(RestTokenRequest(spec.room, spec.identity, spec.name, spec.ttlSeconds, RestGrants(g.publish, g.subscribe, g.sources, g.message)))
        }
        if (!res.status.isSuccess()) {
            val err = runCatching { lenient.decodeFromString<RestError>(res.bodyAsText()).error }.getOrNull()
            throw PurpleumeApiException(res.status.value, err?.code ?: "http_${res.status.value}", err?.message ?: res.status.description)
        }
        val body = res.body<RestTokenResponse>()
        return IssuedToken(body.token, Instant.parse(body.expiresAt))
    }

    companion object {
        private val lenient = Json {
            ignoreUnknownKeys = true
            explicitNulls = false // leave unset grants out: anything left out is allowed
        }

        /** The client, with the CIO engine; tests pass a mock engine. */
        fun defaultClient(engine: HttpClientEngine = CIO.create()) = HttpClient(engine) {
            install(ContentNegotiation) { json(lenient) }
            install(HttpTimeout) {
                requestTimeoutMillis = 5_000
                connectTimeoutMillis = 3_000
            }
            expectSuccess = false
        }
    }
}
