//! A signed session cookie and the AuthUser extractor. This stands in for
//! your own sign-in (tower-sessions, or your identity provider's middleware):
//! whatever you use, the token handler only needs an extractor that yields
//! the signed-in user or rejects with 401.

use axum::extract::FromRequestParts;
use axum::http::header::COOKIE;
use axum::http::request::Parts;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::app::{AppError, AppState};

pub const COOKIE_NAME: &str = "token_axum_session";
pub const SESSION_SECONDS: i64 = 8 * 3600;

/// The signed-in user as the cookie keeps it. In your app this is your user
/// record; the identity in the token is its id.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AuthUser {
    pub id: String,
    pub name: String,
    pub role: String,
    /// Unix seconds after which the cookie is not accepted.
    pub until: i64,
}

#[derive(Clone)]
pub struct SessionKey(Vec<u8>);

impl SessionKey {
    /// Derived from the API key secret, so that the example needs one secret.
    pub fn from_secret(secret: &str) -> Self {
        Self(mac(secret.as_bytes(), b"token-rust-axum session v1"))
    }

    /// The cookie's value: base64url(JSON).base64url(HMAC-SHA256 of that).
    pub fn seal(&self, user: &AuthUser) -> String {
        let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(user).expect("a user serializes"));
        let tag = URL_SAFE_NO_PAD.encode(mac(&self.0, body.as_bytes()));
        format!("{body}.{tag}")
    }

    pub fn open(&self, value: &str, now: i64) -> Option<AuthUser> {
        let (body, tag) = value.split_once('.')?;
        let tag = URL_SAFE_NO_PAD.decode(tag).ok()?;
        let mut check = Hmac::<Sha256>::new_from_slice(&self.0).ok()?;
        check.update(body.as_bytes());
        // verify_slice compares in constant time.
        check.verify_slice(&tag).ok()?;
        let user: AuthUser = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()?;
        (user.until > now).then_some(user)
    }
}

fn mac(key: &[u8], message: &[u8]) -> Vec<u8> {
    let mut m = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes a key of any length");
    m.update(message);
    m.finalize().into_bytes().to_vec()
}

/// The Set-Cookie header: HttpOnly, SameSite=Lax, Secure on https.
pub fn set_cookie(value: &str, max_age: i64, secure: bool) -> String {
    format!(
        "{COOKIE_NAME}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{}",
        if secure { "; Secure" } else { "" }
    )
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let settings = state.ready()?;
        let now = crate::app::now();
        parts
            .headers
            .get_all(COOKIE)
            .iter()
            .filter_map(|h| h.to_str().ok())
            .flat_map(|h| h.split(';'))
            .filter_map(|pair| pair.trim().strip_prefix(&format!("{COOKIE_NAME}=")).map(str::to_owned))
            .find_map(|value| settings.session_key.open(&value, now))
            .ok_or(AppError::SignInFirst)
    }
}
