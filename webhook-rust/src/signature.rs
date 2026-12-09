//! The `Purpleume-Signature` check, written out as the webhooks page describes
//! it: `t=<unix seconds>,v1=<hex>`, where `v1` is
//! `HMAC-SHA256(secret, "<t>.<raw body>")`. While a rotated secret overlaps the
//! old one the header carries two `v1` values; either may match.

use hmac::{Hmac, Mac};
use sha2::Sha256;

/// How far `t` may be from the server's clock.
pub const TOLERANCE_SECS: i64 = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rejected {
    /// No header, no `t`, no `v1`, or values that do not parse.
    Format,
    /// `t` is more than 5 minutes from the clock: a replay, or a clock that is off.
    Expired,
    /// No `v1` matches: another secret, or a body that was changed on the way.
    Mismatch,
}

impl std::fmt::Display for Rejected {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Rejected::Format => "FORMAT",
            Rejected::Expired => "EXPIRED",
            Rejected::Mismatch => "MISMATCH",
        })
    }
}

/// Checks `header` against the exact bytes of the body. `now` is in Unix seconds.
pub fn verify(body: &[u8], header: &str, secret: &str, now: i64) -> Result<(), Rejected> {
    // t as it was sent: the HMAC covers those characters, not a re-printed number.
    let mut t: Option<&str> = None;
    let mut candidates: Vec<Vec<u8>> = Vec::new();
    for part in header.split(',') {
        let Some((key, value)) = part.trim().split_once('=') else {
            continue;
        };
        match key {
            "t" => t = Some(value),
            // A value that is not hex cannot match; skip it.
            "v1" => candidates.extend(hex::decode(value).ok()),
            _ => {}
        }
    }
    let t_raw = t.ok_or(Rejected::Format)?;
    let t: i64 = t_raw.parse().map_err(|_| Rejected::Format)?;
    if candidates.is_empty() {
        return Err(Rejected::Format);
    }
    if now.abs_diff(t) > TOLERANCE_SECS.unsigned_abs() {
        return Err(Rejected::Expired);
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes a key of any length");
    mac.update(t_raw.as_bytes());
    mac.update(b".");
    mac.update(body);
    // verify_slice compares in constant time.
    if candidates.iter().any(|given| mac.clone().verify_slice(given).is_ok()) {
        Ok(())
    } else {
        Err(Rejected::Mismatch)
    }
}

/// The header purpleUMe would send for `body`: for tests and for replaying a
/// stored event to your own receiver.
pub fn sign(body: &[u8], secret: &str, t: i64) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes a key of any length");
    mac.update(format!("{t}.").as_bytes());
    mac.update(body);
    format!("t={t},v1={}", hex::encode(mac.finalize().into_bytes()))
}
