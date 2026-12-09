use webhook_rust::signature::{Rejected, sign, verify};

const SECRET: &str = "whsec_test_0123456789abcdef";
const BODY: &[u8] = br#"{"id":"evt_1","type":"webhook.test","created":1796799712,"data":{"message":"hi"}}"#;
const NOW: i64 = 1_796_799_712;

#[test]
fn the_documented_formula() {
    // HMAC-SHA256(secret, "<t>.<raw body>") in hex, computed independently of sign().
    use hmac::{Hmac, Mac};
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(SECRET.as_bytes()).unwrap();
    mac.update(format!("{NOW}.").as_bytes());
    mac.update(BODY);
    let header = format!("t={NOW},v1={}", hex::encode(mac.finalize().into_bytes()));
    assert_eq!(header, sign(BODY, SECRET, NOW));
    assert_eq!(verify(BODY, &header, SECRET, NOW), Ok(()));
}

#[test]
fn either_v1_of_a_rotation() {
    let old = sign(BODY, "whsec_old", NOW);
    let new = sign(BODY, SECRET, NOW);
    let v1_old = old.split_once(",v1=").unwrap().1;
    let v1_new = new.split_once(",v1=").unwrap().1;
    assert_eq!(verify(BODY, &format!("t={NOW},v1={v1_old},v1={v1_new}"), SECRET, NOW), Ok(()));
    assert_eq!(verify(BODY, &format!("t={NOW}, v1={v1_new}, v1={v1_old}"), "whsec_old", NOW), Ok(()));
}

#[test]
fn another_secret_or_another_body() {
    let header = sign(BODY, SECRET, NOW);
    assert_eq!(verify(BODY, &header, "whsec_other", NOW), Err(Rejected::Mismatch));
    // The same JSON with one space more: other bytes, so no match.
    let spaced = br#"{"id": "evt_1","type":"webhook.test","created":1796799712,"data":{"message":"hi"}}"#;
    assert_eq!(verify(spaced, &header, SECRET, NOW), Err(Rejected::Mismatch));
}

#[test]
fn five_minutes_either_way() {
    let header = sign(BODY, SECRET, NOW);
    assert_eq!(verify(BODY, &header, SECRET, NOW + 300), Ok(()));
    assert_eq!(verify(BODY, &header, SECRET, NOW - 300), Ok(()));
    assert_eq!(verify(BODY, &header, SECRET, NOW + 301), Err(Rejected::Expired));
    assert_eq!(verify(BODY, &header, SECRET, NOW - 301), Err(Rejected::Expired));
}

#[test]
fn malformed_headers() {
    let v1 = sign(BODY, SECRET, NOW).split_once(",v1=").unwrap().1.to_string();
    for header in [
        String::new(),
        format!("v1={v1}"),
        format!("t={NOW}"),
        format!("t=abc,v1={v1}"),
        format!("t={NOW},v1=not-hex"),
        "garbage".to_string(),
    ] {
        assert_eq!(verify(BODY, &header, SECRET, NOW), Err(Rejected::Format), "{header}");
    }
    // t written with a leading zero is signed as written.
    let padded = sign(BODY, SECRET, NOW).replacen("t=", "t=0", 1);
    assert_eq!(verify(BODY, &padded, SECRET, NOW), Err(Rejected::Mismatch));
}
