//! What hora's Worker (`worker/`) takes from this binary while both exist:
//! the operations with their schemas, and the data.

use hora::model::{Actor, ConfirmEntries, CreateProject, EntryVersion, LogEntry, SetTimezone};
use hora::ops::OPS;
use hora::store::{Store, export_json};
use serde_json::{Value, json};

#[test]
fn the_workers_operations_are_these() {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/worker/src/ops.json"))
        .unwrap();
    let theirs: Vec<Value> = serde_json::from_str(&text).unwrap();
    let names: Vec<&str> = theirs
        .iter()
        .map(|op| op["name"].as_str().unwrap())
        .collect();
    let ours: Vec<&str> = OPS.iter().map(|op| op.name).collect();
    assert_eq!(names, ours);
    for (op, theirs) in OPS.iter().zip(theirs) {
        // The Worker has no host zone, so there the zone can't be unset.
        if op.name == "timezone_set" {
            continue;
        }
        let mut ours = op.describe();
        ours["input_schema"]
            .as_object_mut()
            .unwrap()
            .remove("$schema");
        let ours = ours
            .to_string()
            .replace("in the server's local time", "in hora's time zone");
        assert_eq!(
            serde_json::from_str::<Value>(&ours).unwrap(),
            theirs,
            "{}",
            op.name
        );
    }
}

#[test]
fn the_json_export_holds_every_table_and_a_time_zone() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let me = Actor::Operator;
    let project = CreateProject {
        slug: "acme".into(),
        name: "Acme".into(),
        client: None,
        billable_default: None,
    };
    store.create_project(&me, project).unwrap();
    let agent = Actor::Agent("claude".into());
    let log = LogEntry {
        project: "acme".into(),
        started_at: Some("2026-11-02T09:00:00-05:00".into()),
        minutes: Some(30),
        description: "Work".into(),
        ..LogEntry::default()
    };
    let entry = store.log(&agent, log).unwrap();
    let entries = vec![EntryVersion {
        id: entry.id.clone(),
        version: 1,
    }];
    store.confirm(&me, ConfirmEntries { entries }).unwrap();

    // Taken while the store is open, as `serve` holds it.
    let data = export_json(dir.path(), Some("Europe/Berlin".into())).unwrap();
    assert_eq!(data["format"], "hora-data");
    assert_eq!(data["schema"], hora::store::DATA_SCHEMA);
    let tables = &data["tables"];
    let row = &tables["entry"][0];
    assert_eq!(row["id"], entry.id);
    assert_eq!(row["version"], 2);
    assert_eq!(row["started_at"], "2026-11-02T09:00:00-05:00");
    assert_eq!(row["author"], "agent:claude");
    assert_eq!(tables["revision"].as_array().unwrap().len(), 2);
    assert_eq!(tables["proposal"], json!([]));
    assert_eq!(tables["setting"][0]["value"], "Europe/Berlin");

    // The data's own setting wins, and a name that is no zone is refused.
    assert!(export_json(dir.path(), Some("Mars/Olympus".into())).is_err());
    let timezone = Some("Asia/Kolkata".into());
    store.set_timezone(&me, SetTimezone { timezone }).unwrap();
    let data = export_json(dir.path(), Some("Europe/Berlin".into())).unwrap();
    assert_eq!(data["tables"]["setting"].as_array().unwrap().len(), 1);
    assert_eq!(data["tables"]["setting"][0]["value"], "Asia/Kolkata");
}
