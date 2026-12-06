use super::{
    rules::{self, Fields, Spec},
    server::Service,
};
use serde_json::json;
use std::sync::Arc;
use tokio::{net::TcpListener, sync::oneshot};

#[tokio::test]
async fn listener_matches_specific_route_rules_and_resets_on_stop() {
    let spec:Spec=serde_json::from_value(json!({"routes":[
        {"method":"*","path":"/orders/*","rules":[{"responses":[{"status":404}]}]},
        {"method":"GET","path":"/orders/:id","rules":[
            {"conditions":[{"field":"query.fail","op":"exists"}],"responses":[{"status":503}]},
            {"store":{"id":"{{request.path.id}}"},"repeatLast":true,"responses":[{"status":202,"body":"{{state.id}}"},{"status":200}]}
        ]}
    ]})).unwrap();
    rules::validate(&spec).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(dir.path().to_owned(), spec, Fields::new(), 0)
        .await
        .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let url = format!("http://{addr}/orders/41");
    let (stop, signal) = oneshot::channel();
    let task = tokio::spawn(Arc::clone(&service).listen(listener, signal));
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    assert_eq!(
        client
            .get(format!("{url}?fail"))
            .send()
            .await
            .unwrap()
            .status(),
        503
    );
    let first = client.get(&url).send().await.unwrap();
    assert_eq!(first.status(), 202);
    assert_eq!(first.text().await.unwrap(), "41");
    assert_eq!(client.get(&url).send().await.unwrap().status(), 200);
    assert_eq!(
        client
            .get(format!("http://{addr}/other"))
            .send()
            .await
            .unwrap()
            .status(),
        404
    );
    assert_eq!(service.traffic.lock().unwrap().count, 4);
    stop.send(()).unwrap();
    task.await.unwrap();
    assert!(client.get(&url).send().await.is_err());
}
#[test]
fn validated_mock_files_and_status_codes() {
    let sample = |reply| {
        serde_json::from_value::<Spec>(
            json!({"routes":[{"method":"GET","path":"/","rules":[{"responses":[reply]}]}]}),
        )
        .unwrap()
    };
    assert!(rules::validate(&sample(json!({"file":"../outside"}))).is_err());
    assert!(rules::validate(&sample(json!({"status":999}))).is_err());
    assert!(rules::validate(&sample(json!({"headers":{"Authorization":"literal"}}))).is_err());
}
