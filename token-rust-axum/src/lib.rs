//! A purpleUMe token endpoint in axum, without an SDK.
//!
//! - `token`: local signing (Ed25519 with a key derived from the API key secret)
//! - `api`: POST /v1/tokens with reqwest
//! - `session`: the mock sign-in's cookie and the AuthUser extractor
//! - `app`: the router, the state and the handlers

pub mod api;
pub mod app;
pub mod session;
pub mod token;
