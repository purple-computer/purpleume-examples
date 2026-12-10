//! The Rust side of the app: the window, the token server's address for the
//! page, and leaving the call before the window closes. The call itself runs
//! in the page, with the purpleUMe Web SDK in the system WebView.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{Emitter, Manager, State, WindowEvent};

/// The token server on this computer, when TOKEN_SERVER_URL is not set.
pub const DEFAULT_TOKEN_SERVER: &str = "http://127.0.0.1:3001";

/// The token server's address: TOKEN_SERVER_URL, or the default. Only an
/// origin is accepted (`http://` or `https://`, a host, maybe a port), so the
/// page cannot be pointed at a path or carry a user name and password.
pub fn token_server_url(value: Option<&str>) -> Result<String, String> {
    let raw = value.map(str::trim).filter(|v| !v.is_empty()).unwrap_or(DEFAULT_TOKEN_SERVER);
    let url = raw.trim_end_matches('/');
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .ok_or_else(|| format!("TOKEN_SERVER_URL must start with https:// or http://, not {url:?}"))?;
    let host = rest.split(':').next().unwrap_or("");
    let port_ok = rest.split_once(':').is_none_or(|(_, port)| port.parse::<u16>().is_ok());
    if host.is_empty() || rest.contains(['/', '?', '#', '@', ' ']) || !port_ok {
        return Err(format!("TOKEN_SERVER_URL must be an origin such as https://tokens.example.com, not {url:?}"));
    }
    Ok(url.to_string())
}

struct Config {
    token_server: Result<String, String>,
}

/// Whether the page is in a call: closing the window then leaves it first.
#[derive(Default)]
struct InCall(AtomicBool);

/// The page asks where to get tokens. The API key secret stays on that server.
#[tauri::command]
fn token_server(config: State<Config>) -> Result<String, String> {
    config.token_server.clone()
}

#[tauri::command]
fn set_in_call(in_call: bool, state: State<InCall>) {
    state.0.store(in_call, Ordering::SeqCst);
}

/// The page has left the call: close the window now.
#[tauri::command]
fn left(window: tauri::Window, state: State<InCall>) {
    state.0.store(false, Ordering::SeqCst);
    let _ = window.destroy();
}

pub fn run() {
    let server = token_server_url(std::env::var("TOKEN_SERVER_URL").ok().as_deref());
    tauri::Builder::default()
        .manage(Config { token_server: server })
        .manage(InCall::default())
        .invoke_handler(tauri::generate_handler![token_server, set_in_call, left])
        .on_window_event(|window, event| {
            // Closing the window during a call: ask the page to call
            // room.disconnect(), so the others see you leave at once. The
            // page answers with `left`; after 1.5 seconds the window closes
            // anyway.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<InCall>().0.swap(false, Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit("leave-call", ());
                    let window = window.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(1500));
                        let _ = window.destroy();
                    });
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_this_computer() {
        assert_eq!(token_server_url(None).unwrap(), DEFAULT_TOKEN_SERVER);
        assert_eq!(token_server_url(Some("  ")).unwrap(), DEFAULT_TOKEN_SERVER);
    }

    #[test]
    fn an_origin_is_accepted() {
        assert_eq!(token_server_url(Some("https://tokens.example.com/")).unwrap(), "https://tokens.example.com");
        assert_eq!(token_server_url(Some("http://192.168.1.20:3001")).unwrap(), "http://192.168.1.20:3001");
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in [
            "tokens.example.com",
            "ftp://tokens.example.com",
            "https://",
            "https://tokens.example.com/api/token",
            "https://user:pass@tokens.example.com",
            "https://tokens.example.com?x=1",
            "http://localhost:port",
            "javascript:alert(1)",
        ] {
            assert!(token_server_url(Some(bad)).is_err(), "{bad} was accepted");
        }
    }
}
