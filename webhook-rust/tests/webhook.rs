//! The whole router without a network: signed deliveries in, tables out.

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use tower::ServiceExt;
use webhook_rust::catchup::{self, EventSource, Page};
use webhook_rust::signature::sign;
use webhook_rust::store::{LiveTrack, Store};
use webhook_rust::webhook::{self, AppState, unix_now};

const SECRET: &str = "whsec_test_0123456789abcdef";

fn event(id: &str, kind: &str, created: i64, data: Value) -> String {
    json!({
        "id": id, "type": kind, "created": created, "region": "global",
        "project": "prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE", "apiVersion": "2026-11-15", "data": data
    })
    .to_string()
}

fn room() -> Value {
    json!({ "sid": "rm_01M9CSQJR85QVFWQM9YC24WCVS", "name": "standup" })
}

fn track(kind: &str, id: &str, created: i64, track_sid: &str, source: &str) -> String {
    event(
        id,
        kind,
        created,
        json!({
            "room": room(),
            "track": { "sid": track_sid, "kind": "video", "source": source },
            "participant": { "sid": "pa_01M9CSQJR81PD8H0NABRX0KXAQ", "identity": "ann" }
        }),
    )
}

struct App {
    state: AppState,
    rx: mpsc::Receiver<String>,
}

fn app(secret: Option<&str>) -> App {
    let (tx, rx) = mpsc::channel(64);
    let state = AppState {
        webhook_secret: secret.map(Arc::from),
        store: Arc::new(Store::open(":memory:").unwrap()),
        queue: tx,
    };
    App { state, rx }
}

async fn post(app: &App, body: &str, header: Option<String>) -> (StatusCode, String) {
    let mut req = Request::post("/webhooks/purpleume").header("content-type", "application/json");
    if let Some(h) = header {
        req = req.header("Purpleume-Signature", h);
    }
    let res = webhook::router(app.state.clone()).oneshot(req.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let status = res.status();
    let text = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    (status, text)
}

async fn deliver(app: &App, body: &str) -> (StatusCode, String) {
    post(app, body, Some(sign(body.as_bytes(), SECRET, unix_now()))).await
}

/// Runs the worker on what is queued so far.
async fn drain(app: &mut App) -> Vec<String> {
    let mut ids = Vec::new();
    while let Ok(id) = app.rx.try_recv() {
        app.state.store.handle(&id, unix_now()).unwrap();
        ids.push(id);
    }
    ids
}

#[tokio::test]
async fn healthz_without_settings() {
    let a = app(None);
    let res = webhook::router(a.state.clone())
        .oneshot(Request::get("/healthz").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}

#[tokio::test]
async fn no_secret_answers_500() {
    let a = app(None);
    let body = event("evt_1", "webhook.test", unix_now(), json!({ "message": "hi" }));
    assert_eq!(deliver(&a, &body).await, (StatusCode::INTERNAL_SERVER_ERROR, "not configured".into()));
}

#[tokio::test]
async fn a_signed_event_once_even_when_delivered_twice() {
    let mut a = app(Some(SECRET));
    let body = event("evt_1", "webhook.test", unix_now(), json!({ "message": "hi" }));
    assert_eq!(deliver(&a, &body).await, (StatusCode::OK, "ok".into()));
    assert_eq!(deliver(&a, &body).await, (StatusCode::OK, "duplicate".into()));
    assert_eq!(drain(&mut a).await, vec!["evt_1".to_string()]);
}

#[tokio::test]
async fn forged_unsigned_old_or_changed_deliveries_are_refused_and_not_recorded() {
    let mut a = app(Some(SECRET));
    let body = event("evt_2", "webhook.test", unix_now(), json!({ "message": "hi" }));
    let bad = StatusCode::BAD_REQUEST;
    assert_eq!(post(&a, &body, Some(sign(body.as_bytes(), "whsec_forged", unix_now()))).await.0, bad);
    assert_eq!(post(&a, &body, None).await.0, bad);
    assert_eq!(post(&a, &body, Some(sign(body.as_bytes(), SECRET, unix_now() - 3600))).await.0, bad);
    let header = sign(body.as_bytes(), SECRET, unix_now());
    assert_eq!(post(&a, &body.replace("hi", "hello"), Some(header)).await.0, bad);
    assert!(drain(&mut a).await.is_empty());
    // The genuine one is still accepted afterwards: nothing was recorded.
    assert_eq!(deliver(&a, &body).await, (StatusCode::OK, "ok".into()));
}

#[tokio::test]
async fn an_unknown_type_is_accepted() {
    let mut a = app(Some(SECRET));
    let body = event("evt_3", "something.new", unix_now(), json!({ "x": 1 }));
    assert_eq!(deliver(&a, &body).await, (StatusCode::OK, "ok".into()));
    assert_eq!(drain(&mut a).await.len(), 1);
}

#[tokio::test]
async fn a_signed_body_that_is_not_an_event_is_400() {
    let a = app(Some(SECRET));
    assert_eq!(deliver(&a, "[1,2]").await, (StatusCode::BAD_REQUEST, "not an event".into()));
}

#[tokio::test]
async fn a_large_body_is_refused() {
    let a = app(Some(SECRET));
    let body = event("evt_4", "webhook.test", unix_now(), json!({ "message": "x".repeat(70_000) }));
    assert_eq!(deliver(&a, &body).await.0, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn live_tracks_follow_the_events_in_any_order() {
    let mut a = app(Some(SECRET));
    let t = unix_now();
    let started = event("evt_10", "room.started", t, json!({ "room": room() }));
    // unpublished of the screen arrives before its published.
    for body in [
        started,
        track("track.unpublished", "evt_13", t + 5, "tr_screen", "screen"),
        track("track.published", "evt_11", t + 1, "tr_cam", "camera"),
        track("track.published", "evt_12", t + 2, "tr_screen", "screen"),
    ] {
        assert_eq!(deliver(&a, &body).await.0, StatusCode::OK);
    }
    drain(&mut a).await;
    let s = a.state.store.clone();
    assert_eq!(s.open_rooms().unwrap(), vec!["standup".to_string()]);
    assert_eq!(
        s.live_tracks().unwrap(),
        vec![LiveTrack { room: "standup".into(), identity: "ann".into(), source: "camera".into() }]
    );

    let finished = event(
        "evt_20",
        "room.finished",
        t + 9,
        json!({ "room": room(), "usage": { "durationSeconds": 9, "participantMinutes": 1 } }),
    );
    assert_eq!(deliver(&a, &finished).await.0, StatusCode::OK);
    // A published that arrives late, after the room finished, does not bring it back.
    assert_eq!(deliver(&a, &track("track.published", "evt_21", t + 3, "tr_mic", "microphone")).await.0, StatusCode::OK);
    drain(&mut a).await;
    assert!(s.open_rooms().unwrap().is_empty());
    assert!(s.live_tracks().unwrap().is_empty());
}

#[tokio::test]
async fn unhandled_events_are_found_again_after_a_restart() {
    let a = app(Some(SECRET));
    let body = event("evt_30", "room.started", unix_now(), json!({ "room": room() }));
    assert_eq!(deliver(&a, &body).await.0, StatusCode::OK);
    // The process stopped before the worker ran.
    assert_eq!(a.state.store.unhandled().unwrap(), vec!["evt_30".to_string()]);
    assert_eq!(a.state.store.handle("evt_30", unix_now()).unwrap().as_deref(), Some("room.started"));
    assert!(a.state.store.unhandled().unwrap().is_empty());
    assert_eq!(a.state.store.handle("evt_30", unix_now()).unwrap(), None);
}

/// Two pages of GET /v1/events; the first event was already delivered by the webhook.
struct StandIn {
    calls: Mutex<Vec<(String, Option<String>)>>,
}

impl EventSource for StandIn {
    async fn page(&self, since: &str, cursor: Option<&str>) -> Result<Page, String> {
        self.calls.lock().unwrap().push((since.to_string(), cursor.map(str::to_string)));
        let t = 1_796_799_712;
        let first: Value = serde_json::from_str(&event("evt_40", "room.started", t, json!({ "room": room() }))).unwrap();
        let second: Value = serde_json::from_str(&track("track.published", "evt_41", t + 1, "tr_cam", "camera")).unwrap();
        Ok(match cursor {
            None => Page { data: vec![first], next_cursor: Some("c2".into()) },
            Some(_) => Page { data: vec![second], next_cursor: None },
        })
    }
}

#[tokio::test]
async fn catch_up_reads_every_page_and_queues_only_what_was_missed() {
    let mut a = app(Some(SECRET));
    let delivered = event("evt_40", "room.started", 1_796_799_712, json!({ "room": room() }));
    assert_eq!(deliver(&a, &delivered).await.0, StatusCode::OK);
    drain(&mut a).await;

    let api = StandIn { calls: Mutex::new(Vec::new()) };
    let (listed, new) = catchup::catch_up(&api, &a.state.store, &a.state.queue, 1_796_799_652).await.unwrap();
    assert_eq!((listed, new), (2, 1));
    assert_eq!(
        *api.calls.lock().unwrap(),
        vec![("2026-12-09T07:00:52Z".to_string(), None), ("2026-12-09T07:00:52Z".to_string(), Some("c2".to_string()))]
    );
    assert_eq!(drain(&mut a).await, vec!["evt_41".to_string()]);
    assert_eq!(a.state.store.live_tracks().unwrap().len(), 1);
}

#[test]
fn rfc3339_dates() {
    assert_eq!(catchup::rfc3339(0), "1970-01-01T00:00:00Z");
    assert_eq!(catchup::rfc3339(951_782_400), "2000-02-29T00:00:00Z");
    assert_eq!(catchup::rfc3339(1_796_799_712), "2026-12-09T07:01:52Z");
}
