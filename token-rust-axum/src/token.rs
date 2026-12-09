//! Signs a purpleUMe connection token without an SDK: the four steps of
//! /docs/concepts/, in order. The key id from the secret, the Ed25519 seed
//! from two HMACs, the header and claims written as JSON by hand (so that the
//! bytes are those of the SDKs), and the signature. The tests at the bottom
//! check every step against the SDKs' test vectors in tests/fixtures/.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signer, SigningKey};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

/// What a participant may do. `None` leaves the member out, which allows it;
/// `sources: Some(vec![])` allows no source at all.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Grants {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publish: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subscribe: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sources: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<bool>,
}

/// The members of the payload. Empty strings and `None` are left out.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claims {
    #[serde(default)]
    pub iss: String,
    #[serde(default)]
    pub aud: String,
    pub sub: String,
    pub jti: String,
    pub iat: i64,
    pub nbf: i64,
    pub exp: i64,
    pub room: String,
    pub region: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub metadata: String,
    pub grants: Option<Grants>,
    pub moderation: Option<bool>,
    #[serde(default)]
    pub max_resolution: String,
    #[serde(default)]
    pub moderation_mode: String,
}

#[derive(Debug, PartialEq)]
pub struct InvalidInput(pub &'static str);

impl std::fmt::Display for InvalidInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

const CROCKFORD: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// Step 1: the API key id, which goes in the header (kid) and in iss.
/// A secret is pum_sk_<ULID of the key id>_<43 characters>.
pub fn key_id_from_secret(secret: &str) -> Result<String, InvalidInput> {
    const BAD: InvalidInput = InvalidInput("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)");
    let rest = secret.strip_prefix("pum_sk_").ok_or(BAD)?;
    let (ulid, tail) = rest.split_once('_').ok_or(BAD)?;
    let ulid_ok = ulid.len() == 26
        && ulid.starts_with(|c: char| ('0'..='7').contains(&c))
        && ulid.chars().all(|c| CROCKFORD.contains(c));
    let tail_ok = tail.len() == 43 && tail.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ulid_ok && tail_ok {
        Ok(format!("key_{ulid}"))
    } else {
        Err(BAD)
    }
}

/// Room names: 1 to 128 of A-Z a-z 0-9 _ . : -
pub fn valid_room(room: &str) -> bool {
    (1..=128).contains(&room.len()) && room.chars().all(|c| c.is_ascii_alphanumeric() || "_.:-".contains(c))
}

/// Identities: 1 to 128 of A-Z a-z 0-9 _ . : @ -
pub fn valid_identity(identity: &str) -> bool {
    (1..=128).contains(&identity.len()) && identity.chars().all(|c| c.is_ascii_alphanumeric() || "_.:@-".contains(c))
}

fn hmac_sha256(key: &[u8], message: &str) -> [u8; 32] {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(message.as_bytes());
    mac.finalize().into_bytes().into()
}

pub fn key_material(secret: &str) -> [u8; 32] {
    hmac_sha256(secret.as_bytes(), "rtc-token-v1")
}

/// Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then
/// HMAC-SHA256(that, "rtc-token-ed25519-v1") is the Ed25519 seed.
pub fn signing_seed(secret: &str) -> [u8; 32] {
    hmac_sha256(&key_material(secret), "rtc-token-ed25519-v1")
}

/// The key, derived once at startup and kept in the app's state.
#[derive(Clone)]
pub struct TokenSigner {
    key_id: String,
    key: SigningKey,
}

impl TokenSigner {
    pub fn new(secret: &str) -> Result<Self, InvalidInput> {
        Ok(Self { key_id: key_id_from_secret(secret)?, key: SigningKey::from_bytes(&signing_seed(secret)) })
    }

    /// The public key the media servers hold, base64url. Only for comparing with the test vectors.
    pub fn public_key(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.key.verifying_key().as_bytes())
    }

    /// Step 4: base64url(header).base64url(payload), signed with Ed25519.
    pub fn sign_claims(&self, mut claims: Claims) -> String {
        claims.iss = self.key_id.clone();
        claims.aud = "rtc".into();
        let input = format!(
            "{}.{}",
            URL_SAFE_NO_PAD.encode(header_json(&self.key_id)),
            URL_SAFE_NO_PAD.encode(payload_json(&claims))
        );
        let signature = self.key.sign(input.as_bytes());
        format!("{input}.{}", URL_SAFE_NO_PAD.encode(signature.to_bytes()))
    }

    /// A token for one participant in one room, valid for `ttl` seconds (60
    /// to 86400). The region is "global", as with the SDKs without a region.
    pub fn mint(&self, room: &str, identity: &str, name: &str, ttl: i64, grants: Grants, now: i64) -> Result<String, InvalidInput> {
        if !valid_room(room) {
            return Err(InvalidInput("room must be 1-128 characters of A-Z a-z 0-9 _ . : -"));
        }
        if !valid_identity(identity) {
            return Err(InvalidInput("identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -"));
        }
        if !(60..=86_400).contains(&ttl) {
            return Err(InvalidInput("ttl must be 60 to 86400 seconds"));
        }
        let jti: [u8; 16] = rand::random();
        Ok(self.sign_claims(Claims {
            sub: identity.into(),
            jti: jti.iter().map(|b| format!("{b:02x}")).collect(),
            iat: now,
            nbf: now,
            exp: now + ttl,
            room: room.into(),
            region: "global".into(),
            name: name.into(),
            grants: Some(grants),
            ..Claims::default()
        }))
    }
}

/// Step 3: JSON written by hand. Short escapes for " \ \b \t \n \f \r; other
/// control characters and U+2028, U+2029 as \u and 4 lowercase hex digits;
/// everything else as it is (UTF-8).
pub fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\t' => out.push_str("\\t"),
            '\n' => out.push_str("\\n"),
            '\u{c}' => out.push_str("\\f"),
            '\r' => out.push_str("\\r"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub fn header_json(key_id: &str) -> String {
    format!(r#"{{"alg":"EdDSA","typ":"JWT","kid":{}}}"#, json_string(key_id))
}

/// Members in this order, optional ones only when set: iss aud sub jti iat
/// nbf exp room region name metadata grants{publish subscribe sources message}
/// moderation maxResolution moderationMode.
pub fn payload_json(c: &Claims) -> String {
    let mut parts = vec![
        format!(r#""iss":{}"#, json_string(&c.iss)),
        format!(r#""aud":{}"#, json_string(&c.aud)),
        format!(r#""sub":{}"#, json_string(&c.sub)),
        format!(r#""jti":{}"#, json_string(&c.jti)),
        format!(r#""iat":{}"#, c.iat),
        format!(r#""nbf":{}"#, c.nbf),
        format!(r#""exp":{}"#, c.exp),
        format!(r#""room":{}"#, json_string(&c.room)),
        format!(r#""region":{}"#, json_string(&c.region)),
    ];
    if !c.name.is_empty() {
        parts.push(format!(r#""name":{}"#, json_string(&c.name)));
    }
    if !c.metadata.is_empty() {
        parts.push(format!(r#""metadata":{}"#, json_string(&c.metadata)));
    }
    if let Some(g) = &c.grants {
        let mut gp = Vec::new();
        if let Some(v) = g.publish {
            gp.push(format!(r#""publish":{v}"#));
        }
        if let Some(v) = g.subscribe {
            gp.push(format!(r#""subscribe":{v}"#));
        }
        if let Some(sources) = &g.sources {
            // An empty list is kept: it means nothing may be published.
            let list: Vec<String> = sources.iter().map(|s| json_string(s)).collect();
            gp.push(format!(r#""sources":[{}]"#, list.join(",")));
        }
        if let Some(v) = g.message {
            gp.push(format!(r#""message":{v}"#));
        }
        parts.push(format!(r#""grants":{{{}}}"#, gp.join(",")));
    }
    if let Some(v) = c.moderation {
        parts.push(format!(r#""moderation":{v}"#));
    }
    if !c.max_resolution.is_empty() {
        parts.push(format!(r#""maxResolution":{}"#, json_string(&c.max_resolution)));
    }
    if !c.moderation_mode.is_empty() {
        parts.push(format!(r#""moderationMode":{}"#, json_string(&c.moderation_mode)));
    }
    format!("{{{}}}", parts.join(","))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn vectors() -> Vec<Value> {
        [include_str!("../tests/fixtures/token_vectors.json"), include_str!("../tests/fixtures/extra_token_vectors.json")]
            .iter()
            .flat_map(|text| serde_json::from_str::<Value>(text).unwrap()["vectors"].as_array().unwrap().clone())
            .collect()
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn every_step_matches_the_sdk_test_vectors() {
        let all = vectors();
        assert_eq!(all.len(), 14);
        for v in all {
            let name = v["name"].as_str().unwrap();
            let secret = v["secret"].as_str().unwrap();
            let claims: Claims = serde_json::from_value(v["claims"].clone()).unwrap();
            assert_eq!(key_id_from_secret(secret).unwrap(), claims.iss, "{name}: key id");
            let signer = TokenSigner::new(secret).unwrap();
            if let Some(material) = v["keyMaterialHex"].as_str() {
                assert_eq!(hex(&key_material(secret)), material, "{name}: key material");
                assert_eq!(hex(&signing_seed(secret)), v["ed25519SeedHex"].as_str().unwrap(), "{name}: seed");
                assert_eq!(signer.public_key(), v["publicKey"].as_str().unwrap(), "{name}: public key");
                assert_eq!(header_json(&claims.iss), v["headerJson"].as_str().unwrap(), "{name}: header");
            }
            assert_eq!(payload_json(&claims), v["payloadJson"].as_str().unwrap(), "{name}: payload");
            assert_eq!(signer.sign_claims(claims), v["token"].as_str().unwrap(), "{name}: token");
        }
    }

    #[test]
    fn mint_sets_the_times_and_the_region_and_a_new_jti() {
        let secret = vectors()[0]["secret"].as_str().unwrap().to_owned();
        let signer = TokenSigner::new(&secret).unwrap();
        let a = signer.mint("standup", "user-42", "", 600, Grants::default(), 1_794_700_800).unwrap();
        let b = signer.mint("standup", "user-42", "", 600, Grants::default(), 1_794_700_800).unwrap();
        let payload: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(a.split('.').nth(1).unwrap()).unwrap()).unwrap();
        assert_eq!(payload["iat"], 1_794_700_800);
        assert_eq!(payload["exp"], 1_794_701_400);
        assert_eq!(payload["region"], "global");
        assert_ne!(a, b);
    }

    #[test]
    fn refuses_bad_input() {
        assert!(TokenSigner::new("pum_sk_nope").is_err());
        assert!(key_id_from_secret("pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYI_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8").is_err());
        let signer = TokenSigner::new(vectors()[0]["secret"].as_str().unwrap()).unwrap();
        assert!(signer.mint("no spaces", "a", "", 600, Grants::default(), 0).is_err());
        assert!(signer.mint("a", "b c", "", 600, Grants::default(), 0).is_err());
        assert!(signer.mint("a", "b", "", 30, Grants::default(), 0).is_err());
    }
}
