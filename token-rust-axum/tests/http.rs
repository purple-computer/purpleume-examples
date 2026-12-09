//! The handlers through the router, without a network: sign-in, the room
//! check, the identity and grants in the token, and the api mode against a
//! stand-in for POST /v1/tokens on 127.0.0.1.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use token_rust_axum::app::{router, AppState, TOKEN_TTL};
use tower::ServiceExt;

// A made-up secret in the right format: these tests never call purpleUMe.
const SECRET: &str = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const HOST: &str = "host passcode 123";
const VIEWER: &str = "viewer passcode 456";

fn env(extra: &[(&str, &str)]) -> HashMap<String, String> {
    let mut e: HashMap<String, String> = [
        ("PURPLEUME_API_SECRET", SECRET),
        ("HOST_PASSCODE", HOST),
        ("VIEWER_PASSCODE", VIEWER),
        ("ROOMS", "lobby,standup.daily"),
    ]
    .iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect();
    for (k, v) in extra {
        e.insert(k.to_string(), v.to_string());
    }
    e
}

fn app() -> Router {
    router(AppState::from_env(&env(&[]), "http://127.0.0.1:9"))
}

async fn send(app: &Router, method: &str, path: &str, cookie: Option<&str>, body: Option<Value>) -> (StatusCode, Option<String>, Value) {
    let mut req = Request::builder().method(method).uri(path);
    if let Some(c) = cookie {
        req = req.header(header::COOKIE, c);
    }
    if body.is_some() {
        req = req.header(header::CONTENT_TYPE, "application/json");
    }
    let req = req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default())).unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let cookie = res.headers().get(header::SET_COOKIE).map(|v| v.to_str().unwrap().split(';').next().unwrap().to_owned());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, cookie, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

async fn sign_in(app: &Router, passcode: &str) -> (String, Value) {
    let (status, cookie, body) = send(app, "POST", "/session", None, Some(json!({ "name": "Ada", "passcode": passcode }))).await;
    assert_eq!(status, StatusCode::OK);
    (cookie.unwrap(), body)
}

fn claims(token: &str) -> Value {
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(token.split('.').nth(1).unwrap()).unwrap()).unwrap()
}

#[tokio::test]
async fn healthz_answers_without_settings() {
    let bare = router(AppState::from_env(&HashMap::new(), "http://127.0.0.1:9"));
    let res = bare.clone().oneshot(Request::get("/healthz").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let (status, _, body) = send(&bare, "POST", "/session", None, Some(json!({}))).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert!(body["error"].as_str().unwrap().starts_with("Set PURPLEUME_API_SECRET"));
}

#[tokio::test]
async fn sign_in_refuses_a_wrong_passcode_a_bad_name_and_a_form() {
    let app = app();
    assert_eq!(send(&app, "POST", "/session", None, Some(json!({ "name": "Ada", "passcode": "nope" }))).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(send(&app, "POST", "/session", None, Some(json!({ "name": "", "passcode": HOST }))).await.0, StatusCode::BAD_REQUEST);
    let form = Request::post("/session").header(header::CONTENT_TYPE, "application/x-www-form-urlencoded").body(Body::from("name=Ada")).unwrap();
    assert_eq!(app.clone().oneshot(form).await.unwrap().status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn a_token_needs_a_session() {
    let app = app();
    let (status, _, body) = send(&app, "POST", "/rooms/lobby/token", None, Some(json!({}))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, json!({ "error": "sign in first" }));
    let forged = "token_axum_session=eyJpZCI6ImFkbWluIn0.AAAA";
    assert_eq!(send(&app, "POST", "/rooms/lobby/token", Some(forged), Some(json!({}))).await.0, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_hosts_token_has_the_room_the_identity_of_the_session_and_the_grants() {
    let app = app();
    let (cookie, me) = sign_in(&app, HOST).await;
    let (status, _, body) = send(&app, "POST", "/rooms/standup.daily/token", Some(&cookie), Some(json!({ "identity": "admin" }))).await;
    assert_eq!(status, StatusCode::OK);
    let c = claims(body["token"].as_str().unwrap());
    assert_eq!(c["room"], "standup.daily");
    assert_eq!(c["sub"], me["identity"]);
    assert_eq!(c["name"], "Ada");
    assert_eq!(c["region"], "global");
    assert_eq!(c["exp"].as_i64().unwrap() - c["iat"].as_i64().unwrap(), TOKEN_TTL);
    assert_eq!(c["grants"], json!({ "publish": true, "subscribe": true, "sources": ["camera", "microphone", "screen"], "message": false }));
}

#[tokio::test]
async fn a_viewers_token_publishes_nothing() {
    let app = app();
    let (cookie, _) = sign_in(&app, VIEWER).await;
    let (_, _, body) = send(&app, "POST", "/rooms/lobby/token", Some(&cookie), Some(json!({}))).await;
    assert_eq!(claims(body["token"].as_str().unwrap())["grants"], json!({ "publish": false, "subscribe": true, "sources": [], "message": false }));
}

#[tokio::test]
async fn rooms_outside_the_list_are_403_and_bad_names_400() {
    let app = app();
    let (cookie, _) = sign_in(&app, HOST).await;
    assert_eq!(send(&app, "POST", "/rooms/other/token", Some(&cookie), Some(json!({}))).await.0, StatusCode::FORBIDDEN);
    assert_eq!(send(&app, "POST", "/rooms/no%20spaces/token", Some(&cookie), Some(json!({}))).await.0, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn sign_out_clears_the_cookie() {
    let app = app();
    let (status, cookie, _) = send(&app, "DELETE", "/session", None, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(cookie.unwrap(), "token_axum_session=");
}

/// A stand-in for purpleUMe on 127.0.0.1 that records what it was sent.
async fn fake_purpleume(answer: (StatusCode, Value)) -> (String, Arc<Mutex<Vec<(String, Value)>>>) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    let fake = Router::new().route(
        "/v1/tokens",
        post(move |headers: axum::http::HeaderMap, Json(body): Json<Value>| {
            let log = log.clone();
            let answer = answer.clone();
            async move {
                let auth = headers.get(header::AUTHORIZATION).unwrap().to_str().unwrap().to_owned();
                log.lock().unwrap().push((auth, body));
                (answer.0, Json(answer.1))
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, fake).await.unwrap() });
    (base, seen)
}

#[tokio::test]
async fn api_mode_posts_the_same_room_identity_and_grants() {
    let (base, seen) = fake_purpleume((StatusCode::CREATED, json!({ "token": "from-the-api", "expiresAt": "2026-12-09T00:10:00Z", "region": "global", "rtcUrl": "wss://global.rtc.purpleume.com/rtc" }))).await;
    let app = router(AppState::from_env(&env(&[("PURPLEUME_TOKEN_MODE", "api")]), &base));
    let (cookie, me) = sign_in(&app, VIEWER).await;
    let (status, _, body) = send(&app, "POST", "/rooms/lobby/token", Some(&cookie), Some(json!({}))).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["token"], "from-the-api");
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].0, format!("Bearer {SECRET}"));
    assert_eq!(seen[0].1, json!({ "room": "lobby", "identity": me["identity"], "name": "Ada", "ttl": 600, "grants": { "publish": false, "subscribe": true, "sources": [], "message": false } }));
}

#[tokio::test]
async fn api_mode_turns_a_refusal_into_502_with_the_code() {
    let (base, _) = fake_purpleume((StatusCode::UNAUTHORIZED, json!({ "error": { "code": "unauthorized", "message": "bad key" } }))).await;
    let app = router(AppState::from_env(&env(&[("PURPLEUME_TOKEN_MODE", "api")]), &base));
    let (cookie, _) = sign_in(&app, HOST).await;
    let (status, _, body) = send(&app, "POST", "/rooms/lobby/token", Some(&cookie), Some(json!({}))).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body["error"], "purpleUMe refused the token: unauthorized");
}

#[tokio::test]
async fn the_page_pins_the_sdk() {
    let res = app().oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap();
    let html = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    assert!(html.contains("@purpleume/rtc@0.1.0-beta.4"));
}
