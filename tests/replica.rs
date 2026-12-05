//! Replicated data (Tracon 0.69). The node that owns hora's data runs
//! `hora export` to make a read copy for the channel's other nodes, which run
//! `serve --read-only` on it: reads answer as on the owner, and every write is
//! refused. A write another node sent the owner names that node and when the
//! call was made, and hora records both.

mod support;

use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::Arc;

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode};
use chrono::{Duration, Local};
use hora::store::{DATA_SCHEMA, Store};
use serde_json::{Value, json};
use support::{BIN, Plugin};
use tower::ServiceExt;

fn bin() -> &'static Path {
    Path::new(BIN)
}

/// Every file under `dir`, by name, with its bytes.
fn files(dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut out: Vec<(String, Vec<u8>)> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| {
            let e = e.unwrap();
            (
                e.file_name().to_string_lossy().into_owned(),
                std::fs::read(e.path()).unwrap(),
            )
        })
        .collect();
    out.sort();
    out
}

fn names(dir: &Path) -> Vec<String> {
    files(dir).into_iter().map(|(name, _)| name).collect()
}

fn set_mode(path: &Path, mode: u32) {
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

fn rfc3339(at: chrono::DateTime<Local>) -> String {
    at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// An owner with a project, a confirmed entry with a pending proposal, a
/// draft, and a running timer.
async fn owner_with_data() -> (Plugin, String) {
    let owner = Plugin::start(|_| {}).await;
    owner.add_project("acme").await;
    let day = (Local::now() - Duration::days(1)).date_naive().to_string();
    let draft = owner
        .call_ok(
            "time_log",
            json!({"project": "acme", "date": day, "minutes": 50, "description": "Release",
                   "refs": ["pr:acme#1"]}),
            "claude",
        )
        .await;
    let id = draft["id"].as_str().unwrap().to_string();
    let (status, body) = owner
        .op(
            "time_confirm",
            json!({"entries": [{"id": id, "version": 1}]}),
        )
        .await;
    assert_eq!(status, 200, "{body}");
    owner
        .call_ok(
            "time_propose",
            json!({"id": id, "version": 2, "minutes": 40, "reason": "Ended early"}),
            "claude",
        )
        .await;
    owner
        .call_ok(
            "time_log",
            json!({"project": "acme", "date": day, "minutes": 15, "description": "Call"}),
            "codex",
        )
        .await;
    owner
        .call_ok(
            "time_start",
            json!({"project": "acme", "description": "Timer",
                   "started_at": rfc3339(Local::now() - Duration::minutes(30))}),
            "claude",
        )
        .await;
    (owner, id)
}

#[tokio::test]
async fn an_export_made_while_serving_reads_the_same_served_read_only() {
    let (owner, id) = owner_with_data().await;
    let out = tempfile::tempdir().unwrap();
    let copy = out.path().join("copy");
    std::fs::create_dir(&copy).unwrap();

    let exported = support::export(bin(), &owner.data, &copy).await;
    assert!(exported.success, "{}", exported.stderr);
    assert_eq!(
        exported.schema(),
        Some(DATA_SCHEMA as i64),
        "{}",
        exported.stdout
    );
    assert_eq!(
        exported.stdout.lines().last(),
        Some(format!("{{\"schema\":{DATA_SCHEMA}}}").as_str())
    );
    // One file, in rollback journal mode (header bytes 18 and 19 are 1), so a
    // read-only open needs no -wal or -shm beside it.
    assert_eq!(names(&copy), ["hora.sqlite3"]);
    let header = std::fs::read(copy.join("hora.sqlite3")).unwrap();
    assert_eq!(&header[18..20], &[1, 1]);

    // The node's read copy, which hora may not write: not even creatable.
    set_mode(&copy.join("hora.sqlite3"), 0o400);
    set_mode(&copy, 0o500);
    let before = files(&copy);
    let reader = Plugin::start_read_only(bin(), &copy).await;

    let from = (Local::now() - Duration::days(7)).date_naive().to_string();
    let to = Local::now().date_naive().to_string();
    let reads = [
        ("time_projects", json!({})),
        ("time_list", json!({"from": from, "to": to})),
        ("time_show", json!({"id": id})),
        ("time_history", json!({"id": id})),
        ("time_status", json!({})),
        (
            "time_summary",
            json!({"from": from, "to": to, "by": "week"}),
        ),
        ("time_proposals", json!({})),
        (
            "time_export",
            json!({"from": from, "to": to, "format": "jsonl"}),
        ),
    ];
    for (tool, args) in &reads {
        let on_owner = owner.call_ok(tool, args.clone(), "claude").await;
        let on_copy = reader.call_ok(tool, args.clone(), "claude").await;
        assert_eq!(on_owner, on_copy, "{tool}");
    }
    let overview = reader.call_ok("time_overview", json!({}), "claude").await;
    let mut owners = owner.call_ok("time_overview", json!({}), "claude").await;
    assert!(owners.get("read_only").is_none(), "{owners}");
    owners["read_only"] = json!(true);
    assert_eq!(overview, owners);
    assert_eq!(overview["drafts"], 2);
    assert_eq!(overview["proposals"], 1);

    // The page reads as it does on the owner, and says it is a read copy.
    let (status, state) = reader.operator("GET", "/api/state", &Value::Null).await;
    assert_eq!(status, 200, "{state}");
    assert_eq!(state["read_only"], true);
    assert_eq!(state["running"]["description"], "Timer");
    let (status, list) = reader.op("time_list", reads[1].1.clone()).await;
    assert_eq!(status, 200, "{list}");
    assert_eq!(list, owner.op("time_list", reads[1].1.clone()).await.1);

    drop(reader);
    assert_eq!(files(&copy), before, "the read copy is untouched");
    set_mode(&copy, 0o700);
}

#[tokio::test]
async fn a_read_copy_refuses_every_write_from_tools_the_page_and_the_agent_api() {
    let (owner, id) = owner_with_data().await;
    let copy = tempfile::tempdir().unwrap();
    let exported = support::export(bin(), &owner.data, copy.path()).await;
    assert!(exported.success, "{}", exported.stderr);
    let before = files(copy.path());
    let reader = Plugin::start_read_only(bin(), copy.path()).await;
    let list = json!({"from": "2000-01-01", "to": "2100-01-01"});
    let listed = reader.call_ok("time_list", list.clone(), "claude").await;

    let writes: Vec<&hora::ops::Op> = hora::ops::OPS.iter().filter(|op| op.writes).collect();
    assert!(writes.len() >= 12, "{}", writes.len());
    for op in writes {
        // Arguments that would pass on the owner, where they matter.
        let args = match op.name {
            "time_log" => json!({"project": "acme", "minutes": 5, "description": "x"}),
            "time_stop" => json!({}),
            "time_edit" => json!({"id": id, "version": 2, "minutes": 5}),
            _ => json!({}),
        };
        if !op.operator_only {
            let answer = reader.call(op.name, args.clone(), "claude").await;
            let result = &answer["result"];
            assert_eq!(result["isError"], true, "{}: {answer}", op.name);
            let body: Value =
                serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
            assert_eq!(body["error"], "read_only", "{}: {body}", op.name);
            assert!(
                body["message"].as_str().unwrap().contains("node that owns"),
                "{body}"
            );
        }
        let (status, body) = reader.op(op.name, args).await;
        assert_eq!(status, 403, "{}: {body}", op.name);
        assert_eq!(body["error"], "read_only", "{}: {body}", op.name);
    }
    assert_eq!(reader.call_ok("time_list", list, "claude").await, listed);
    drop(reader);
    assert_eq!(files(copy.path()), before);

    // Standalone `serve --read-only` refuses the agent API's writes too.
    let app = hora::http::App {
        store: Arc::new(Store::open_read_only(copy.path()).unwrap()),
        origin: "http://127.0.0.1:4530".into(),
    };
    let router = hora::http::router(app);
    for (path, agent) in [
        ("/api/agent/ops/time_log", Some("claude-code")),
        ("/api/ops/project_create", None),
    ] {
        let mut request = Request::post(path)
            .header("host", "127.0.0.1:4530")
            .header("content-type", "application/json");
        request = match agent {
            Some(agent) => request.header("x-hora-agent", agent),
            None => request.header("origin", "http://127.0.0.1:4530"),
        };
        let body = json!({"project": "acme", "minutes": 5, "description": "x",
                          "slug": "new", "name": "New"});
        let response = router
            .clone()
            .oneshot(request.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{path}");
        let bytes = to_bytes(response.into_body(), 1 << 20).await.unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"], "read_only", "{path}: {body}");
    }
    assert_eq!(files(copy.path()), before);
}

#[tokio::test]
async fn export_copies_the_database_plugin_toml_names_and_refuses_what_it_cannot_copy() {
    // The database where plugin.toml's data_dir points, as on a host that
    // kept its standalone database, closed so it has no -wal or -shm.
    let store_dir = tempfile::tempdir().unwrap();
    {
        let store = Store::open(store_dir.path()).unwrap();
        store
            .create_project(
                &hora::model::Actor::Operator,
                hora::model::CreateProject {
                    slug: "acme".into(),
                    name: "Acme".into(),
                    client: None,
                    billable_default: None,
                },
            )
            .unwrap();
    }
    assert_eq!(names(store_dir.path()), ["hora.sqlite3"]);
    let data = tempfile::tempdir().unwrap();
    std::fs::write(
        data.path().join("plugin.toml"),
        format!(
            "data_dir = {:?}\nagent_listen = \"127.0.0.1:4530\"\n",
            store_dir.path()
        ),
    )
    .unwrap();

    let copy = tempfile::tempdir().unwrap();
    let exported = support::export(bin(), data.path(), copy.path()).await;
    assert!(exported.success, "{}", exported.stderr);
    assert_eq!(exported.schema(), Some(DATA_SCHEMA as i64));
    // The database alone: plugin.toml is this host's, not the data.
    assert_eq!(names(copy.path()), ["hora.sqlite3"]);
    let read = Store::open_read_only(copy.path()).unwrap();
    assert_eq!(read.projects().unwrap()[0].slug, "acme");
    assert!(read.read_only());

    // Into a directory that is not empty: refused.
    let again = support::export(bin(), data.path(), copy.path()).await;
    assert!(!again.success);
    assert!(again.stderr.contains("not empty"), "{}", again.stderr);
    assert_eq!(again.schema(), None);

    // A database in the data directory itself (a snapshot this node took as
    // its own) beside a data_dir pointing elsewhere: refused, not guessed.
    std::fs::copy(
        copy.path().join("hora.sqlite3"),
        data.path().join("hora.sqlite3"),
    )
    .unwrap();
    let out = tempfile::tempdir().unwrap();
    let both = support::export(bin(), data.path(), out.path()).await;
    assert!(!both.success);
    assert!(both.stderr.contains("remove data_dir"), "{}", both.stderr);

    // Once data_dir is gone, the data directory's own database is exported.
    std::fs::write(
        data.path().join("plugin.toml"),
        "agent_listen = \"127.0.0.1:4530\"\n",
    )
    .unwrap();
    let own = support::export(bin(), data.path(), out.path()).await;
    assert!(own.success, "{}", own.stderr);

    // Nothing to export yet: an error, never an empty copy that would wipe
    // the other nodes' read copies.
    let empty = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let none = support::export(bin(), empty.path(), out.path()).await;
    assert!(!none.success);
    assert!(none.stderr.contains("has not run"), "{}", none.stderr);
    assert!(names(out.path()).is_empty());
}

#[tokio::test]
async fn a_write_another_node_sent_takes_its_call_time_and_records_the_node() {
    let owner = Plugin::start(|_| {}).await;
    owner.add_project("acme").await;
    let now = Local::now();
    let ms = |at: chrono::DateTime<Local>| at.timestamp_millis();
    let at = |at: chrono::DateTime<Local>| {
        hora::time::format(&hora::time::Zone::Host.at_ms(at.timestamp_millis()).unwrap())
    };

    // A timer started and stopped while the owner was away: the calls' times,
    // not when they arrived.
    let started_at = now - Duration::minutes(50);
    let stopped_at = now - Duration::minutes(20);
    let started = owner
        .call_forwarded(
            "time_start",
            json!({"project": "acme", "description": "Queued timer"}),
            "claude",
            "bazzite",
            ms(started_at),
        )
        .await;
    assert_eq!(started["started_at"], at(started_at));
    assert_eq!(started["node"], "bazzite");
    assert_eq!(started["session"], "remote-session");
    assert_eq!(started["author"], "agent:claude");
    let stopped = owner
        .call_forwarded("time_stop", json!({}), "claude", "bazzite", ms(stopped_at))
        .await;
    assert_eq!(stopped["ended_at"], at(stopped_at));
    assert_eq!(stopped["minutes"], 30);
    let history = owner
        .call_ok("time_history", json!({"id": started["id"]}), "claude")
        .await;
    let nodes: Vec<&Value> = history
        .as_array()
        .unwrap()
        .iter()
        .map(|r| &r["node"])
        .collect();
    assert_eq!(nodes, [&json!("bazzite"), &json!("bazzite")]);

    // A log with no date is for the day the call was made.
    let called = now - Duration::days(2);
    let logged = owner
        .call_forwarded(
            "time_log",
            json!({"project": "acme", "minutes": 20, "description": "Queued log"}),
            "claude",
            "bazzite",
            ms(called),
        )
        .await;
    assert_eq!(
        logged["date"],
        hora::time::Zone::Host
            .at_ms(ms(called))
            .unwrap()
            .date_naive()
            .to_string()
    );

    // A call time ahead of the owner's clock is taken as now.
    let ahead = owner
        .call_forwarded(
            "time_start",
            json!({"project": "acme", "description": "Skewed"}),
            "claude",
            "bazzite",
            ms(Local::now() + Duration::hours(1)),
        )
        .await;
    let start =
        chrono::DateTime::parse_from_rfc3339(ahead["started_at"].as_str().unwrap()).unwrap();
    assert!(start <= Local::now().fixed_offset(), "{ahead}");

    // Proposals and their withdrawal record the node too.
    let (status, _) = owner
        .op(
            "time_confirm",
            json!({"entries": [{"id": logged["id"], "version": 1}]}),
        )
        .await;
    assert_eq!(status, 200);
    let proposal = owner
        .call_forwarded(
            "time_propose",
            json!({"id": logged["id"], "version": 2, "minutes": 10, "reason": "Shorter"}),
            "claude",
            "bazzite",
            ms(now),
        )
        .await;
    assert_eq!(proposal["node"], "bazzite");
    let withdrawn = owner
        .call_forwarded(
            "time_withdraw",
            json!({"id": proposal["id"]}),
            "claude",
            "laptop",
            ms(now),
        )
        .await;
    assert_eq!(withdrawn["node"], "bazzite");
    assert_eq!(withdrawn["decided_node"], "laptop");

    // A call made on this node names none.
    let local = owner
        .call_ok(
            "time_log",
            json!({"project": "acme", "minutes": 5, "description": "Here"}),
            "claude",
        )
        .await;
    assert!(local.get("node").is_none(), "{local}");
}
