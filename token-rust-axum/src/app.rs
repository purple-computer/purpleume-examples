//! The router, its shared state, and the handlers.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, SET_COOKIE};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::api::{ApiError, TokenApi};
use crate::session::{set_cookie, AuthUser, SessionKey, SESSION_SECONDS};
use crate::token::{valid_room, Grants, TokenSigner};

const NAME_MAX: usize = 40;

/// How tokens are made: signed here, or by POST /v1/tokens.
#[derive(Clone)]
pub enum TokenSource {
    Local(TokenSigner),
    Api(TokenApi),
}

/// Everything the handlers need, built once at startup.
pub struct Settings {
    pub source: TokenSource,
    pub host_passcode: String,
    pub viewer_passcode: String,
    pub rooms: Vec<String>,
    pub session_key: SessionKey,
    pub secure_cookie: bool,
}

/// Shared by every request through Router::with_state. None until the secret
/// and the host passcode are set: /healthz still answers, the rest says what
/// is missing.
#[derive(Clone)]
pub struct AppState(Option<Arc<Settings>>);

impl AppState {
    /// From environment variables (main) or a map (tests). `api_base` is where
    /// the api mode sends POST /v1/tokens.
    pub fn from_env(env: &HashMap<String, String>, api_base: &str) -> Self {
        let get = |k: &str| env.get(k).map(|v| v.trim().to_owned()).unwrap_or_default();
        let secret = get("PURPLEUME_API_SECRET");
        let host_passcode = get("HOST_PASSCODE");
        let Ok(signer) = TokenSigner::new(&secret) else { return Self(None) };
        if host_passcode.len() < 12 {
            return Self(None);
        }
        let source = match get("PURPLEUME_TOKEN_MODE").as_str() {
            "api" => TokenSource::Api(TokenApi::new(&secret, api_base)),
            _ => TokenSource::Local(signer),
        };
        let rooms = env.get("ROOMS").map(String::as_str).unwrap_or("lobby");
        Self(Some(Arc::new(Settings {
            source,
            host_passcode,
            viewer_passcode: get("VIEWER_PASSCODE"),
            rooms: rooms.split(',').map(str::trim).filter(|r| !r.is_empty()).map(str::to_owned).collect(),
            session_key: SessionKey::from_secret(&secret),
            secure_cookie: get("SESSION_COOKIE_SECURE") == "1",
        })))
    }

    pub fn is_ready(&self) -> bool {
        self.0.is_some()
    }

    pub fn ready(&self) -> Result<&Settings, AppError> {
        self.0.as_deref().ok_or(AppError::NotConfigured)
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Every failure carries a status code and a short message, and no internal detail.
#[derive(Debug)]
pub enum AppError {
    NotConfigured,
    BadRequest(&'static str),
    WrongPasscode,
    SignInFirst,
    NotJson,
    Forbidden,
    Upstream(ApiError),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            AppError::NotConfigured => (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server".to_owned(),
            ),
            AppError::BadRequest(m) => (StatusCode::BAD_REQUEST, m.to_owned()),
            AppError::WrongPasscode => (StatusCode::UNAUTHORIZED, "wrong passcode".to_owned()),
            AppError::SignInFirst => (StatusCode::UNAUTHORIZED, "sign in first".to_owned()),
            AppError::NotJson => (StatusCode::UNSUPPORTED_MEDIA_TYPE, "send JSON".to_owned()),
            AppError::Forbidden => (StatusCode::FORBIDDEN, "you may not enter this room".to_owned()),
            AppError::Upstream(e) => {
                eprintln!("POST /v1/tokens failed: {} {}", e.status, e.code);
                (StatusCode::BAD_GATEWAY, format!("purpleUMe refused the token: {}", e.code))
            }
        };
        (status, [(CACHE_CONTROL, "no-store")], Json(json!({ "error": message }))).into_response()
    }
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/", get(|| async { Html(include_str!("../static/index.html")) }))
        .route("/healthz", get(|| async { "ok" }))
        .route("/session", post(sign_in).delete(sign_out))
        .route("/rooms/{room}/token", post(token))
        .with_state(state)
}

/// Compares digests, so the time taken says nothing about the passcode.
fn same(given: &str, expected: &str) -> bool {
    let (a, b) = (Sha256::digest(given.as_bytes()), Sha256::digest(expected.as_bytes()));
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Cookies go with every request from this site, so a POST must be JSON: a
/// form on another site cannot send that without a CORS preflight, which
/// this server never allows.
fn require_json(headers: &HeaderMap) -> Result<(), AppError> {
    let json = headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|v| v.starts_with("application/json"));
    if json { Ok(()) } else { Err(AppError::NotJson) }
}

#[derive(Deserialize)]
struct SignIn {
    #[serde(default)]
    name: String,
    #[serde(default)]
    passcode: String,
}

/// POST /session: a stand-in for your sign-in. A passcode per role.
async fn sign_in(State(state): State<AppState>, headers: HeaderMap, body: String) -> Result<Response, AppError> {
    let s = state.ready()?;
    require_json(&headers)?;
    let req: SignIn = serde_json::from_str(&body).map_err(|_| AppError::BadRequest("send JSON with name and passcode"))?;
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX || name.chars().any(char::is_control) {
        return Err(AppError::BadRequest("name: 1 to 40 characters"));
    }
    let role = if same(&req.passcode, &s.host_passcode) {
        "host"
    } else if s.viewer_passcode.len() >= 12 && same(&req.passcode, &s.viewer_passcode) {
        "viewer"
    } else {
        return Err(AppError::WrongPasscode);
    };
    // The identity is made here once and kept in the cookie, so every token
    // of this sign-in, and every reconnect, is the same participant.
    let id_bytes: [u8; 6] = rand::random();
    let user = AuthUser {
        id: format!("user-{}", id_bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()),
        name: name.to_owned(),
        role: role.to_owned(),
        until: now() + SESSION_SECONDS,
    };
    let cookie = set_cookie(&s.session_key.seal(&user), SESSION_SECONDS, s.secure_cookie);
    let body = json!({ "identity": user.id, "name": user.name, "role": role, "rooms": s.rooms });
    Ok(([(SET_COOKIE, cookie), (CACHE_CONTROL, "no-store".to_owned())], Json(body)).into_response())
}

/// DELETE /session
async fn sign_out(State(state): State<AppState>) -> Response {
    let secure = state.ready().map(|s| s.secure_cookie).unwrap_or(false);
    (StatusCode::NO_CONTENT, [(SET_COOKIE, set_cookie("", 0, secure))]).into_response()
}

/// Seconds a token can be used to join. People already in the call stay
/// connected after that; the page's getToken asks again when it reconnects.
pub const TOKEN_TTL: i64 = 600;

// purpleume:excerpt start
/// What each role may do, every field set: anything left out of grants is
/// allowed. The page has no chat, so nobody gets the message grant.
pub fn grants_for(role: &str) -> Grants {
    let publish = role == "host";
    Grants {
        publish: Some(publish),
        subscribe: Some(true),
        sources: Some(if publish { vec!["camera".into(), "microphone".into(), "screen".into()] } else { vec![] }),
        message: Some(false),
    }
}

/// POST /rooms/{room}/token: a token for the signed-in user. The identity,
/// the name and the grants come from the session, never from the request.
async fn token(State(state): State<AppState>, user: AuthUser, Path(room): Path<String>, headers: HeaderMap) -> Result<Response, AppError> {
    let s = state.ready()?;
    require_json(&headers)?;
    if !valid_room(&room) {
        return Err(AppError::BadRequest("room: 1 to 128 characters of A-Z a-z 0-9 _ . : -"));
    }
    // Which room: only the rooms of this app. Look up membership in your database here.
    if !s.rooms.contains(&room) {
        return Err(AppError::Forbidden);
    }
    let grants = grants_for(&user.role);
    let token = match &s.source {
        // No network: an Ed25519 signature with the key derived at startup.
        TokenSource::Local(signer) => signer
            .mint(&room, &user.id, &user.name, TOKEN_TTL, grants, now())
            .map_err(|e| AppError::BadRequest(e.0))?,
        // One HTTP call: purpleUMe signs and checks the account and the region.
        TokenSource::Api(api) => api
            .create_token(&room, &user.id, &user.name, TOKEN_TTL, &grants)
            .await
            .map_err(AppError::Upstream)?,
    };
    println!("token {} {} {}", user.id, user.role, room);
    let body = json!({ "token": token, "room": room, "identity": user.id, "role": user.role });
    Ok(([(CACHE_CONTROL, "no-store")], Json(body)).into_response())
}
// purpleume:excerpt end
