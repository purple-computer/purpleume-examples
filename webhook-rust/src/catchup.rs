//! Catching up at start: `GET /v1/events` lists the project's events of the
//! last 30 days, whether or not a delivery reached this receiver. Each one goes
//! through the same table, so the events already recorded are skipped by id.

use crate::store::{Event, Store};
use serde::Deserialize;
use serde_json::Value;
use std::sync::Arc;
use tokio::sync::mpsc;

#[derive(Debug, Deserialize)]
pub struct Page {
    pub data: Vec<Value>,
    #[serde(rename = "nextCursor")]
    pub next_cursor: Option<String>,
}

/// One page of `GET /v1/events`. A trait so that the tests can stand in for the API.
pub trait EventSource {
    fn page(&self, since: &str, cursor: Option<&str>) -> impl Future<Output = Result<Page, String>> + Send;
}

/// The REST API, with the API key secret as the bearer token.
pub struct Api {
    pub client: reqwest::Client,
    pub base: String,
    pub secret: String,
}

impl Api {
    pub fn new(base: &str, secret: &str) -> Api {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("an HTTP client");
        Api { client, base: base.trim_end_matches('/').to_string(), secret: secret.to_string() }
    }
}

impl EventSource for Api {
    async fn page(&self, since: &str, cursor: Option<&str>) -> Result<Page, String> {
        let mut query = vec![("since", since), ("limit", "200")];
        if let Some(c) = cursor {
            query.push(("cursor", c));
        }
        let res = self
            .client
            .get(format!("{}/v1/events", self.base))
            .bearer_auth(&self.secret)
            .query(&query)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("GET /v1/events answered {status}: {text}"));
        }
        res.json::<Page>().await.map_err(|e| e.to_string())
    }
}

/// Reads every page from `since` (Unix seconds) and queues the events not seen
/// before. Returns (listed, new).
pub async fn catch_up(
    source: &impl EventSource,
    store: &Arc<Store>,
    queue: &mpsc::Sender<String>,
    since: i64,
) -> Result<(usize, usize), String> {
    let since = rfc3339(since);
    let (mut listed, mut new) = (0, 0);
    let mut cursor: Option<String> = None;
    loop {
        let page = source.page(&since, cursor.as_deref()).await?;
        for raw in page.data {
            listed += 1;
            let Ok(event) = serde_json::from_value::<Event>(raw.clone()) else {
                continue;
            };
            let store = store.clone();
            let id = event.id.clone();
            let recorded = tokio::task::spawn_blocking(move || store.record(&event, &raw.to_string()))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| e.to_string())?;
            if recorded {
                new += 1;
                let _ = queue.send(id).await;
            }
        }
        match page.next_cursor {
            Some(c) if !c.is_empty() => cursor = Some(c),
            _ => return Ok((listed, new)),
        }
    }
}

/// Unix seconds as `2026-12-09T07:01:52Z`, the form `since` takes.
pub fn rfc3339(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}
