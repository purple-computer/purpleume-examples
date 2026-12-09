use std::collections::HashMap;

use token_rust_axum::{api, app};

#[tokio::main]
async fn main() {
    let env: HashMap<String, String> = std::env::vars().collect();
    // The key is derived (or the HTTP client built) once, here, and shared
    // by every request through the router's state.
    let state = app::AppState::from_env(&env, api::BASE_URL);
    if !state.is_ready() {
        eprintln!("Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more): /session and the token answer 500 until then.");
    }
    let port = env.get("PORT").and_then(|p| p.parse::<u16>().ok()).unwrap_or(3000);
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.expect("bind the port");
    println!("Open http://localhost:{port}");
    axum::serve(listener, app::router(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("serve");
}
