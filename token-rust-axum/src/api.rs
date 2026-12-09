//! POST /v1/tokens with reqwest: the other way to get a token. One Client,
//! built once with a timeout, lives in the app's state.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::token::Grants;

pub const BASE_URL: &str = "https://api.purpleume.com";

#[derive(Clone)]
pub struct TokenApi {
    client: reqwest::Client,
    base: String,
    secret: String,
}

#[derive(Serialize)]
struct TokenRequest<'a> {
    room: &'a str,
    identity: &'a str,
    name: &'a str,
    ttl: i64,
    grants: &'a Grants,
}

#[derive(Deserialize)]
struct TokenResponse {
    token: String,
}

#[derive(Deserialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Deserialize)]
struct ErrorDetail {
    code: String,
}

/// Why purpleUMe did not give a token: its error code (unauthorized,
/// plan_resolution_limit, ...) or "unreachable".
#[derive(Debug)]
pub struct ApiError {
    pub status: u16,
    pub code: String,
}

impl TokenApi {
    pub fn new(secret: &str, base: &str) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .build()
            .expect("the HTTP client");
        Self { client, base: base.trim_end_matches('/').to_owned(), secret: secret.to_owned() }
    }

    pub async fn create_token(&self, room: &str, identity: &str, name: &str, ttl: i64, grants: &Grants) -> Result<String, ApiError> {
        let unreachable = |e: reqwest::Error| ApiError { status: 503, code: if e.is_timeout() { "timeout".into() } else { "unreachable".into() } };
        let res = self
            .client
            .post(format!("{}/v1/tokens", self.base))
            .bearer_auth(&self.secret)
            .json(&TokenRequest { room, identity, name, ttl, grants })
            .send()
            .await
            .map_err(unreachable)?;
        let status = res.status().as_u16();
        let text = res.text().await.map_err(unreachable)?;
        if (200..300).contains(&status) {
            return serde_json::from_str::<TokenResponse>(&text)
                .map(|r| r.token)
                .map_err(|_| ApiError { status, code: "bad_response".into() });
        }
        let code = serde_json::from_str::<ErrorBody>(&text).map(|b| b.error.code).unwrap_or_else(|_| format!("http_{status}"));
        Err(ApiError { status, code })
    }
}
