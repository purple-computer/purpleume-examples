//! `POST /webhooks/purpleume` and `GET /healthz`.

use crate::signature;
use crate::store::{Event, Store};
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc;

#[derive(Clone)]
pub struct AppState {
    /// The endpoint's signing secret (whsec_...). None: every delivery gets 500.
    pub webhook_secret: Option<Arc<str>>,
    pub store: Arc<Store>,
    /// Event ids for the worker, which applies them after the answer.
    pub queue: mpsc::Sender<String>,
}

pub fn router(state: AppState) -> Router {
    Router::new()
        .route(
            "/webhooks/purpleume",
            // Events are small; refuse anything larger than 64 KiB before reading it.
            post(receive).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route("/healthz", get(|| async { "ok" }))
        .with_state(state)
}

pub fn unix_now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

// purpleume:excerpt start
/// Bytes, not Json: the signature covers the body exactly as it arrived.
async fn receive(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> (StatusCode, &'static str) {
    let Some(secret) = state.webhook_secret.as_deref() else {
        eprintln!("Set PURPLEUME_WEBHOOK_SECRET: deliveries are answered 500 until then");
        return (StatusCode::INTERNAL_SERVER_ERROR, "not configured");
    };
    let header = headers.get("purpleume-signature").and_then(|v| v.to_str().ok()).unwrap_or("");
    if let Err(why) = signature::verify(&body, header, secret, unix_now()) {
        eprintln!("Rejected a delivery: {why}");
        return (StatusCode::BAD_REQUEST, "invalid signature");
    }
    // Only now does a JSON parser see the body.
    let Ok(event) = serde_json::from_slice::<Event>(&body) else {
        return (StatusCode::BAD_REQUEST, "not an event");
    };
    let text = String::from_utf8_lossy(&body).into_owned();
    let store = state.store.clone();
    let recorded = tokio::task::spawn_blocking({
        let event = event.clone();
        move || store.record(&event, &text)
    })
    .await;
    match recorded {
        // A retry or a resend: answer 2xx so the retries stop, and do nothing.
        Ok(Ok(false)) => (StatusCode::OK, "duplicate"),
        Ok(Ok(true)) => {
            println!("accepted {} {}", event.id, event.kind);
            // The worker applies it after this answer; purpleUMe waits at most 10 seconds.
            let _ = state.queue.send(event.id).await;
            (StatusCode::OK, "ok")
        }
        // Not recorded: a 5xx makes purpleUMe deliver it again later.
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "could not record the event"),
    }
}
// purpleume:excerpt end

/// The worker: applies each queued event in its own transaction. An event whose
/// work fails stays unhandled in the table and is tried again at the next start.
pub async fn work(store: Arc<Store>, mut queue: mpsc::Receiver<String>) {
    while let Some(id) = queue.recv().await {
        let store = store.clone();
        let result = tokio::task::spawn_blocking(move || {
            let kind = store.handle(&id, unix_now())?;
            let rooms = store.open_rooms()?.len();
            let tracks = store.live_tracks()?.len();
            Ok::<_, rusqlite::Error>((id, kind, rooms, tracks))
        })
        .await;
        match result {
            Ok(Ok((id, Some(kind), rooms, tracks))) => {
                println!("handled {id} {kind}: {rooms} open rooms, {tracks} live tracks")
            }
            Ok(Ok((_, None, _, _))) => {}
            Ok(Err(e)) => eprintln!("could not handle an event: {e}"),
            Err(e) => eprintln!("the worker task failed: {e}"),
        }
    }
}
