use std::sync::Arc;
use tokio::sync::mpsc;
use webhook_rust::{catchup, store::Store, webhook};

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

#[tokio::main]
async fn main() {
    let webhook_secret = env("PURPLEUME_WEBHOOK_SECRET");
    if webhook_secret.is_none() {
        eprintln!("Set PURPLEUME_WEBHOOK_SECRET (see .env.example): deliveries are answered 500 until then");
    }
    let db = env("EVENTS_DB").unwrap_or_else(|| "events.db".into());
    let store = Arc::new(Store::open(&db).unwrap_or_else(|e| panic!("cannot open {db}: {e}")));
    let (tx, rx) = mpsc::channel::<String>(1024);
    tokio::spawn(webhook::work(store.clone(), rx));

    // Events recorded before the last stop but not handled yet.
    for id in store.unhandled().expect("read the events table") {
        let _ = tx.send(id).await;
    }

    // With an API key secret, read what was missed while this receiver was down.
    if let Some(api_secret) = env("PURPLEUME_API_SECRET") {
        let base = env("PURPLEUME_API_BASE").unwrap_or_else(|| "https://api.purpleume.com".into());
        let hours: i64 = env("PURPLEUME_CATCH_UP_HOURS").and_then(|h| h.parse().ok()).unwrap_or(24);
        if hours > 0 {
            let since = match store.newest_created() {
                Ok(Some(newest)) => newest - 60,
                _ => webhook::unix_now() - hours * 3600,
            };
            let (store, tx) = (store.clone(), tx.clone());
            tokio::spawn(async move {
                let api = catchup::Api::new(&base, &api_secret);
                match catchup::catch_up(&api, &store, &tx, since).await {
                    Ok((listed, new)) => println!("catch-up: {listed} events listed, {new} new"),
                    Err(e) => eprintln!("could not catch up from GET /v1/events: {e}"),
                }
            });
        }
    }

    let state = webhook::AppState { webhook_secret: webhook_secret.map(Arc::from), store, queue: tx };
    let port = env("PORT").unwrap_or_else(|| "8080".into());
    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}"))
        .await
        .unwrap_or_else(|e| panic!("cannot listen on port {port}: {e}"));
    println!("Listening on http://localhost:{port}/webhooks/purpleume");
    axum::serve(listener, webhook::router(state))
        .with_graceful_shutdown(shutdown())
        .await
        .expect("the server");
}

/// Ctrl+C, or SIGTERM from the platform when it stops or replaces the container.
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
