// A token endpoint for purpleUMe in Ktor: sign-in with a bearer session,
// POST /api/rooms/{room}/token inside authenticate, GET /healthz, and a test
// page at /.
package example.tokens

import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.auth.Authentication
import io.ktor.server.auth.authenticate
import io.ktor.server.auth.bearer
import io.ktor.server.auth.principal
import io.ktor.server.engine.embeddedServer
import io.ktor.server.http.content.staticResources
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.calllogging.CallLogging
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.forwardedheaders.XForwardedHeaders
import io.ktor.server.plugins.origin
import io.ktor.server.plugins.ratelimit.RateLimit
import io.ktor.server.plugins.ratelimit.RateLimitName
import io.ktor.server.plugins.ratelimit.rateLimit
import io.ktor.server.request.receive
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import kotlin.time.Duration.Companion.minutes

fun main() {
    val settings = Settings.fromEnv(System.getenv())
    settings.problem?.let { println("Not ready: $it. Tokens are refused until it is set.") }
    embeddedServer(Netty, port = settings.port, host = "0.0.0.0") {
        module(settings, trustProxy = System.getenv("TRUST_PROXY") == "1")
    }.start(wait = true)
}

/** The session of the request, as the bearer authentication found it. */
data class SessionPrincipal(val session: String, val user: User)

fun Application.module(
    settings: Settings,
    issuer: TokenIssuer = if (settings.tokenMode == "rest") RestTokenIssuer(settings.apiSecret) else LocalTokenIssuer(settings.apiSecret),
    sessions: Sessions = Sessions(),
    trustProxy: Boolean = false,
) {
    install(ContentNegotiation) { json() }
    install(CallLogging)
    // Behind Render's or Railway's proxy, the client's address is in X-Forwarded-For.
    if (trustProxy) install(XForwardedHeaders)
    install(RateLimit) {
        register(RateLimitName("login")) {
            rateLimiter(limit = 10, refillPeriod = 1.minutes)
            requestKey { it.request.origin.remoteAddress }
        }
        register(RateLimitName("token")) {
            rateLimiter(limit = 30, refillPeriod = 1.minutes)
            requestKey { it.request.headers[HttpHeaders.Authorization].orEmpty() }
        }
    }
    install(Authentication) {
        // The app sends the session it got from /api/login as a bearer token,
        // as an Android app does with its own API.
        bearer("session") {
            authenticate { credential -> sessions.find(credential.token)?.let { SessionPrincipal(credential.token, it) } }
        }
    }

    routing {
        get("/healthz") { call.respond(mapOf("ok" to true)) }
        staticResources("/", "static")

        rateLimit(RateLimitName("login")) {
            post("/api/login") {
                call.noStore()
                settings.problem?.let { return@post call.respond(HttpStatusCode.InternalServerError, ErrorResponse(it)) }
                val body = runCatching { call.receive<LoginRequest>() }.getOrNull()
                    ?: return@post call.respond(HttpStatusCode.BadRequest, ErrorResponse("Send JSON with name and passcode"))
                val name = body.name.trim()
                if (name.isEmpty() || name.length > 40) {
                    return@post call.respond(HttpStatusCode.BadRequest, ErrorResponse("name must be 1 to 40 characters"))
                }
                val role = roleFor(body.passcode, settings)
                    ?: return@post call.respond(HttpStatusCode.Unauthorized, ErrorResponse("Wrong passcode"))
                val (session, user) = sessions.signIn(name, role)
                call.respond(LoginResponse(session, user.identity, user.name, user.role, settings.rooms))
            }
        }

        authenticate("session") {
            rateLimit(RateLimitName("token")) {
                post("/api/rooms/{room}/token") {
                    call.noStore()
                    settings.problem?.let { return@post call.respond(HttpStatusCode.InternalServerError, ErrorResponse(it)) }
                    val user = call.principal<SessionPrincipal>()!!.user
                    val room = call.parameters["room"].orEmpty()
                    if (!RoomTokens.mayEnter(user, room, settings)) {
                        return@post call.respond(HttpStatusCode.Forbidden, ErrorResponse("You may not enter this room"))
                    }
                    try {
                        call.respond(RoomTokens.issueFor(user, room, issuer))
                    } catch (e: PurpleumeApiException) {
                        call.application.environment.log.warn("POST /v1/tokens: ${e.status} ${e.code}")
                        call.respond(HttpStatusCode.BadGateway, ErrorResponse("purpleUMe refused the token: ${e.code}"))
                    }
                }
            }
            post("/api/logout") {
                sessions.signOut(call.principal<SessionPrincipal>()!!.session)
                call.respond(HttpStatusCode.NoContent)
            }
        }
    }
}

private fun ApplicationCall.noStore() = response.header(HttpHeaders.CacheControl, "no-store")
