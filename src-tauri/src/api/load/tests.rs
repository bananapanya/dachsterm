use super::{
    metrics::{Distribution, Sample, Stats},
    model::Spec,
    schedule::{self, Control},
    work::Work,
};
use crate::api::{collection, mock};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::{mpsc, watch};

fn spec() -> Spec {
    serde_json::from_value(
        json!({"mock":"measure","maxUsers":16,"model":"open","stages":[{"seconds":3,"target":100}],
    "scenarios":[{"name":"form","weight":1,"requests":["form.req.json"]}]}),
    )
    .unwrap()
}
async fn setup(s: Spec) -> (tempfile::TempDir, Arc<mock::server::Service>, Arc<Work>) {
    let dir = tempfile::tempdir().unwrap();
    let root = collection::canonical_root(dir.path()).unwrap();
    collection::create(&root, "Test").unwrap();
    let mut replies = vec![json!({"body":"ok"}); 9];
    replies.push(json!({"delayMs":40,"body":"ok"}));
    let service = mock::test_service(
        dir.path(),
        json!({"routes":[{"path":"/users/:id","method":"GET","rules":[{"responses":replies}]}]}),
    )
    .await;
    let doc = json!({"format":1,"name":"form","seq":1,"method":"GET","url":"https://unresolvable.invalid/users/{{$seq 4 key=index}}",
                   "checks":[{"target":"body","op":"eq","expected":"ok"}]});
    std::fs::write(dir.path().join("form.req.json"), doc.to_string()).unwrap();
    s.validate().unwrap();
    let work = Arc::new(
        Work::compile(&root, Arc::downgrade(&service), s, |_| {
            Ok(Default::default())
        })
        .unwrap(),
    );
    (dir, service, work)
}
#[tokio::test]
async fn internal_mock_arrival_rate_and_delayed_tenth_percentile() {
    let (_dir, _service, work) = setup(spec()).await;
    let (_control, requests) = mpsc::channel(8);
    let (_lifetime, closed) = watch::channel(());
    let (events, mut feed) = mpsc::channel(8);
    let task = tokio::spawn(schedule::run(work, "test".into(), requests, closed, events));
    let mut points = Vec::new();
    while let Some(event) = feed.recv().await {
        points.push(serde_json::to_value(event).unwrap());
    }
    task.await.unwrap();
    let last = points.last().unwrap();
    assert_eq!(last["phase"], "finished");
    let m = &last["total"];
    assert_eq!(m["errors"], 0, "{last}");
    assert_eq!(last["missed"], 0);
    assert!((294..=306).contains(&m["count"].as_u64().unwrap()), "{m}");
    assert!(m["rawP95"].as_f64().unwrap() >= 38., "{m}");
    assert!(
        m["p50"].as_f64().unwrap() < m["p95"].as_f64().unwrap(),
        "{m}"
    );
    assert_eq!(m["bytes"].as_u64(), m["count"].as_u64().map(|n| n * 2));
    assert_eq!(
        points
            .iter()
            .map(|e| e["interval"]["count"].as_u64().unwrap())
            .sum::<u64>(),
        m["count"].as_u64().unwrap()
    );
}
#[tokio::test]
async fn mock_lifetime_aborts_work_and_an_upstream_is_ineligible() {
    let (dir, _, work) = setup(spec()).await;
    let (_tx, rx) = mpsc::channel::<Control>(1);
    let (lifetime, closed) = watch::channel(());
    let (events, mut feed) = mpsc::channel(8);
    let task = tokio::spawn(schedule::run(work, "close".into(), rx, closed, events));
    drop(lifetime);
    tokio::time::timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap();
    let event = serde_json::to_value(feed.recv().await.unwrap()).unwrap();
    assert_eq!(event["phase"], "failed");
    let svc = mock::test_service(
        dir.path(),
        json!({"upstream":"http://forbidden.invalid","routes":[]}),
    )
    .await;
    assert!(
        svc.measure(hyper::Request::new(hyper::body::Bytes::new()))
            .await
            .is_err()
    );
}
#[test]
fn histograms_and_runtime_only_rows() {
    let mut stats = Stats::default();
    for i in 0..100 {
        let sample = Sample {
            index: 0,
            status: 200,
            error: None,
            sent: 5,
            received: 7,
            raw_us: 1000,
            corrected_us: if i >= 90 { 51000 } else { 1000 },
        };
        stats.add(&sample);
    }
    let metric = stats.all.snapshot();
    assert_eq!(metric.count, 100);
    assert!(metric.p95 > 50.);
    assert!(metric.raw_p95 < 1.1);
    assert_eq!(metric.histogram.iter().map(|(_, n)| n).sum::<u64>(), 100);
    assert_eq!(std::mem::take(&mut stats.interval).snapshot().count, 100);
    assert_eq!(
        stats.interval.snapshot().count,
        Distribution::default().snapshot().count
    );
    let mut s = spec();
    s.rows.push(
        [("id".into(), "private runtime data".into())]
            .into_iter()
            .collect(),
    );
    let v = serde_json::to_value(&s).unwrap();
    assert_eq!(v.get("rows"), None::<&Value>);
    assert_eq!(v["template"], "smoke");
}

#[tokio::test]
async fn last_dataset_row_finishes_when_other_users_are_waiting() {
    use super::model::{DataEnd, Model};
    let mut s = spec();
    s.model = Model::Closed;
    s.max_users = 4;
    s.stages[0].target = 4;
    s.data_end = DataEnd::Stop;
    s.rows
        .push([("item".into(), "last".into())].into_iter().collect());
    let (_dir, _service, work) = setup(s).await;
    let (_control, rx) = mpsc::channel(1);
    let (_lifetime, closed) = watch::channel(());
    let (events, mut feed) = mpsc::channel(4);
    schedule::run(work, "dataset".into(), rx, closed, events).await;
    let e = serde_json::to_value(feed.recv().await.unwrap()).unwrap();
    assert_eq!(e["phase"], "finished");
    assert_eq!(e["total"]["statuses"]["200"], 1);
}
