//! The time zone is hora's own setting, kept in its data. A Tracon node
//! starts hora with an empty environment, and a node in UTC would otherwise
//! date and stamp everything in UTC. These run hora as a node on a UTC host
//! would (`TZ=UTC`), with Asia/Kolkata set.

mod support;

use std::path::Path;

use chrono::{Duration, Utc};
use chrono_tz::Asia::Kolkata;
use serde_json::{Value, json};
use support::{BIN, Plugin};

const UTC_HOST: &[(&str, &str)] = &[("TZ", "UTC")];

/// Today in Kolkata, as either side of a midnight the test may straddle.
fn kolkata_days() -> [String; 2] {
    let now = Utc::now();
    [
        now.with_timezone(&Kolkata).date_naive().to_string(),
        (now + Duration::seconds(5))
            .with_timezone(&Kolkata)
            .date_naive()
            .to_string(),
    ]
}

#[tokio::test]
async fn a_utc_host_with_kolkata_set_keeps_local_time_in_kolkata() {
    let owner = Plugin::start_env(UTC_HOST).await;
    owner.add_project("acme").await;

    // Unset: the host's zone, which is UTC.
    let overview = owner.call_ok("time_overview", json!({}), "claude").await;
    assert_eq!(overview["utc_offset"], "+00:00", "{overview}");
    assert_eq!(overview["timezone_source"], "host");
    assert_eq!(overview["timezone"], "UTC");

    // Set on the page, as the operator.
    let (status, state) = owner
        .op("timezone_set", json!({"timezone": "Asia/Kolkata"}))
        .await;
    assert_eq!(status, 200, "{state}");
    assert_eq!(state["timezone"], "Asia/Kolkata");
    let overview = owner.call_ok("time_overview", json!({}), "claude").await;
    assert_eq!(overview["utc_offset"], "+05:30");
    assert_eq!(overview["timezone_source"], "setting");
    assert!(kolkata_days().contains(&overview["today"].as_str().unwrap().to_string()));
    let (_, page) = owner.operator("GET", "/api/state", &Value::Null).await;
    assert_eq!(page["timezone"], "Asia/Kolkata");
    assert_eq!(page["timezone_source"], "setting");

    // A timer records +05:30, and a time typed without an offset is Kolkata's.
    let started = owner
        .call_ok(
            "time_start",
            json!({"project": "acme", "description": "Timer"}),
            "claude",
        )
        .await;
    assert!(
        started["started_at"].as_str().unwrap().ends_with("+05:30"),
        "{started}"
    );
    // Stopped in the same second it would be refused, so drop the draft.
    owner
        .call_ok(
            "time_delete",
            json!({"id": started["id"], "version": started["version"]}),
            "claude",
        )
        .await;
    let day = kolkata_days()[0].clone();
    let yesterday = (chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").unwrap()
        - Duration::days(1))
    .to_string();
    let logged = owner
        .call_ok(
            "time_log",
            json!({"project": "acme", "description": "Typed",
                   "started_at": format!("{yesterday} 09:00"),
                   "ended_at": format!("{yesterday} 10:30")}),
            "claude",
        )
        .await;
    assert_eq!(logged["started_at"], format!("{yesterday}T09:00:00+05:30"));
    assert_eq!(logged["minutes"], 90);

    // A write queued on another node at 19:00 UTC, half past midnight in
    // Kolkata, is for the next day.
    let called = chrono::DateTime::parse_from_rfc3339("2026-11-30T19:00:00Z")
        .unwrap()
        .timestamp_millis();
    let queued = owner
        .call_forwarded(
            "time_log",
            json!({"project": "acme", "minutes": 20, "description": "Queued"}),
            "claude",
            "bazzite",
            called,
        )
        .await;
    assert_eq!(queued["date"], "2026-12-01");

    // An agent cannot set it: it is no tool, and hora refuses it to agents.
    let answer = owner
        .call("timezone_set", json!({"timezone": "UTC"}), "claude")
        .await;
    assert!(answer.get("error").is_some(), "{answer}");
    let (status, refused) = owner
        .op("timezone_set", json!({"timezone": "Nowhere/City"}))
        .await;
    assert_eq!(status, 400, "{refused}");

    // A read copy, served on a UTC host too, keeps the copy's zone, and
    // refuses to change it.
    let copy = tempfile::tempdir().unwrap();
    let exported = support::export(Path::new(BIN), &owner.data, copy.path()).await;
    assert!(exported.success, "{}", exported.stderr);
    assert_eq!(exported.schema(), Some(hora::store::DATA_SCHEMA as i64));
    let reader = Plugin::start_read_only_env(Path::new(BIN), copy.path(), UTC_HOST).await;
    let overview = reader.call_ok("time_overview", json!({}), "claude").await;
    assert_eq!(overview["timezone"], "Asia/Kolkata");
    assert_eq!(overview["utc_offset"], "+05:30");
    assert_eq!(overview["read_only"], true);
    assert!(kolkata_days().contains(&overview["today"].as_str().unwrap().to_string()));
    let (status, refused) = reader.op("timezone_set", json!({"timezone": "UTC"})).await;
    assert_eq!(status, 403, "{refused}");
    assert_eq!(refused["error"], "read_only");
    // The default list range ends on Kolkata's today.
    let listed = reader.call_ok("time_list", json!({}), "claude").await;
    assert_eq!(
        listed,
        owner.call_ok("time_list", json!({}), "claude").await
    );
}
