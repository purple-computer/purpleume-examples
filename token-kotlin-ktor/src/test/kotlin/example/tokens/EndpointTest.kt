package example.tokens

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.contentType
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.time.Instant
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

const val SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

class EndpointTest {
    private val settings = Settings(
        apiSecret = SECRET,
        hostPasscode = "host passcode 1",
        viewerPasscode = "viewer passcode 1",
        rooms = listOf("lobby", "team:standup"),
    )
    private val now = Instant.parse("2026-12-09T10:00:00Z")

    private fun ApplicationTestBuilder.client() = createClient { install(ContentNegotiation) { json() } }

    private suspend fun HttpClient.login(passcode: String, name: String = "Ann"): HttpResponse =
        post("/api/login") {
            contentType(ContentType.Application.Json)
            setBody(LoginRequest(name, passcode))
        }

    private suspend fun HttpClient.session(passcode: String) =
        Json.parseToJsonElement(login(passcode).bodyAsText()).jsonObject["session"]!!.jsonPrimitive.content

    private fun payload(token: String): JsonObject =
        Json.parseToJsonElement(String(Base64.getUrlDecoder().decode(token.split('.')[1]))).jsonObject

    @Test
    fun `a host gets a token for a room of the app, with the identity of the session`() = testApplication {
        application { module(settings, issuer = LocalTokenIssuer(SECRET) { now }) }
        val client = client()
        val login = Json.parseToJsonElement(client.login("host passcode 1").bodyAsText()).jsonObject
        assertEquals("host", login["role"]!!.jsonPrimitive.content)
        val res = client.post("/api/rooms/team:standup/token") { bearerAuth(login["session"]!!.jsonPrimitive.content) }
        assertEquals(HttpStatusCode.OK, res.status)
        assertEquals("no-store", res.headers[HttpHeaders.CacheControl])
        val body = Json.parseToJsonElement(res.bodyAsText()).jsonObject
        val p = payload(body["token"]!!.jsonPrimitive.content)
        assertEquals(login["identity"], p["sub"])
        assertEquals(login["identity"], body["identity"])
        assertEquals("team:standup", p["room"]!!.jsonPrimitive.content)
        assertEquals("Ann", p["name"]!!.jsonPrimitive.content)
        assertEquals("global", p["region"]!!.jsonPrimitive.content)
        assertEquals("key_01JCM4T8Z2Q0V7N3K5R9XB6DYE", p["iss"]!!.jsonPrimitive.content)
        assertEquals(600, p["exp"]!!.jsonPrimitive.long - p["iat"]!!.jsonPrimitive.long)
        assertEquals("2026-12-09T10:10:00Z", body["expiresAt"]!!.jsonPrimitive.content)
        assertEquals("""{"publish":true,"subscribe":true,"sources":["camera","microphone","screen"],"message":false}""", p["grants"].toString())
    }

    @Test
    fun `a viewer may watch but not publish`() = testApplication {
        application { module(settings) }
        val client = client()
        val res = client.post("/api/rooms/lobby/token") { bearerAuth(client.session("viewer passcode 1")) }
        val p = payload(Json.parseToJsonElement(res.bodyAsText()).jsonObject["token"]!!.jsonPrimitive.content)
        assertEquals("""{"publish":false,"subscribe":true,"sources":[],"message":false}""", p["grants"].toString())
    }

    @Test
    fun `no token without a session, for another room, or after sign-out`() = testApplication {
        application { module(settings) }
        val client = client()
        assertEquals(HttpStatusCode.Unauthorized, client.post("/api/rooms/lobby/token").status)
        assertEquals(HttpStatusCode.Unauthorized, client.post("/api/rooms/lobby/token") { bearerAuth("made-up") }.status)
        val session = client.session("host passcode 1")
        assertEquals(HttpStatusCode.Forbidden, client.post("/api/rooms/elsewhere/token") { bearerAuth(session) }.status)
        assertEquals(HttpStatusCode.NoContent, client.post("/api/logout") { bearerAuth(session) }.status)
        assertEquals(HttpStatusCode.Unauthorized, client.post("/api/rooms/lobby/token") { bearerAuth(session) }.status)
    }

    @Test
    fun `sign-in checks the passcode and the name`() = testApplication {
        application { module(settings) }
        val client = client()
        assertEquals(HttpStatusCode.Unauthorized, client.login("wrong passcode").status)
        assertEquals(HttpStatusCode.BadRequest, client.login("host passcode 1", name = " ").status)
        assertEquals(HttpStatusCode.BadRequest, client.post("/api/login") { contentType(ContentType.Application.Json); setBody(TextContent("[", ContentType.Application.Json)) }.status)
    }

    @Test
    fun `viewers are off without VIEWER_PASSCODE`() = testApplication {
        application { module(settings.copy(viewerPasscode = "")) }
        assertEquals(HttpStatusCode.Unauthorized, client().login("").status)
    }

    @Test
    fun `sign-in is rate limited per address`() = testApplication {
        application { module(settings) }
        val client = client()
        val codes = (1..11).map { client.login("wrong passcode").status }
        assertEquals(HttpStatusCode.Unauthorized, codes[9])
        assertEquals(HttpStatusCode.TooManyRequests, codes[10])
    }

    @Test
    fun `without settings, health is fine and tokens are refused`() = testApplication {
        application { module(Settings()) }
        val client = client()
        assertEquals(HttpStatusCode.OK, client.get("/healthz").status)
        val res = client.login("anything at all")
        assertEquals(HttpStatusCode.InternalServerError, res.status)
        assertTrue(res.bodyAsText().contains("PURPLEUME_API_SECRET"))
    }

    @Test
    fun `the test page is served`() = testApplication {
        application { module(settings) }
        val res = client().get("/")
        assertEquals(HttpStatusCode.OK, res.status)
        assertTrue(res.bodyAsText().contains("@purpleume/rtc@0.1.0-beta.4"))
    }

    @Test
    fun `REST mode asks POST v1 tokens with the secret as bearer`() = testApplication {
        var seen: JsonObject? = null
        var auth: String? = null
        var url: String? = null
        val engine = MockEngine { req ->
            auth = req.headers[HttpHeaders.Authorization]
            url = req.url.toString()
            seen = Json.parseToJsonElement(String(req.body.toByteArray())).jsonObject
            respond(
                """{"token":"tok-from-api","expiresAt":"2026-12-09T10:10:00Z","region":"global","rtcUrl":"wss://global.rtc.purpleume.com/rtc"}""",
                HttpStatusCode.Created,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        }
        val rest = RestTokenIssuer(SECRET, RestTokenIssuer.defaultClient(engine))
        application { module(settings.copy(tokenMode = "rest"), issuer = rest) }
        val client = client()
        val login = Json.parseToJsonElement(client.login("viewer passcode 1").bodyAsText()).jsonObject
        val res = client.post("/api/rooms/lobby/token") { bearerAuth(login["session"]!!.jsonPrimitive.content) }
        assertEquals(HttpStatusCode.OK, res.status)
        assertTrue(res.bodyAsText().contains("tok-from-api"))
        assertEquals("https://api.purpleume.com/v1/tokens", url)
        assertEquals("Bearer $SECRET", auth)
        val body = seen!!
        assertEquals("lobby", body["room"]!!.jsonPrimitive.content)
        assertEquals(login["identity"], body["identity"])
        assertEquals(600, body["ttl"]!!.jsonPrimitive.long)
        assertEquals(0, body["grants"]!!.jsonObject["sources"]!!.jsonArray.size)
    }

    @Test
    fun `REST mode passes on a refusal as 502`() = testApplication {
        val engine = MockEngine {
            respond(
                """{"error":{"code":"unauthorized","message":"invalid API key"}}""",
                HttpStatusCode.Unauthorized,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        }
        val rest = RestTokenIssuer(SECRET, RestTokenIssuer.defaultClient(engine))
        application { module(settings.copy(tokenMode = "rest"), issuer = rest) }
        val client = client()
        val res = client.post("/api/rooms/lobby/token") { bearerAuth(client.session("host passcode 1")) }
        assertEquals(HttpStatusCode.BadGateway, res.status)
        assertTrue(res.bodyAsText().contains("unauthorized"))
    }

    @Test
    fun `settings from the environment`() {
        val s = Settings.fromEnv(mapOf("ROOMS" to " a, b ,,", "PORT" to "4301", "TOKEN_MODE" to ""))
        assertEquals(listOf("a", "b"), s.rooms)
        assertEquals(4301, s.port)
        assertEquals("local", s.tokenMode)
        assertEquals(listOf("lobby"), Settings.fromEnv(emptyMap()).rooms)
    }
}
