use super::*;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

#[test]
fn headers_are_bounded_checked_and_kept_out_of_debug_output() {
    let rows = |name: &str, value: &str| {
        [RequestHeader {
            name: name.into(),
            value: value.into(),
        }]
    };
    let headers = request_headers(&rows("Authorization", "Fixture value")).unwrap();
    assert!(headers["authorization"].is_sensitive());
    assert!(!format!("{headers:?}").contains("Fixture value"));
    for name in [
        "Host",
        "Transfer-Encoding",
        "Content-Length",
        "Connection",
        "Content-Type",
        "Invalid Name",
    ] {
        assert!(request_headers(&rows(name, "value")).is_err());
    }
    assert!(request_headers(&rows("x-example", "a\r\nx-injected: b")).is_err());
    let oversized = "x".repeat(16 * 1024);
    assert!(request_headers(&rows("x-example", &oversized)).is_err());
}

#[tokio::test]
async fn matches_editor_post_body_and_content_type_at_the_receiving_server() {
    use crate::api::http::{Exchange, RequestInput};
    use serde_json::json;
    let directory = tempfile::tempdir().unwrap();
    let scenarios = [
        (json!({"type":"none"}), None, None, ""),
        (
            json!({"type":"json","text":""}),
            None,
            Some("application/json"),
            "",
        ),
        (
            json!({"type":"json","text":"{\"n\":2}"}),
            None,
            Some("application/json"),
            "{\"n\":2}",
        ),
        (
            json!({"type":"text","text":"plain"}),
            None,
            Some("text/plain; charset=utf-8"),
            "plain",
        ),
        (
            json!({"type":"form","rows":[{"name":"x","value":"a b"},{"name":"x","value":"+"}]}),
            None,
            Some("application/x-www-form-urlencoded"),
            "x=a+b&x=%2B",
        ),
        (
            json!({"type":"text","text":"override"}),
            Some("Application/JSON; charset=UTF-8"),
            Some("Application/JSON; charset=UTF-8"),
            "override",
        ),
    ];
    for (body, declared, expected_type, expected_body) in scenarios {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/post", listener.local_addr().unwrap());
        let receiver = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                request.push(socket.read_u8().await.unwrap());
            }
            let headers = String::from_utf8(request).unwrap();
            let header = |name: &str| {
                headers
                    .lines()
                    .filter_map(|line| line.split_once(':'))
                    .find(|(key, _)| key.eq_ignore_ascii_case(name))
                    .map(|(_, value)| value.trim().to_owned())
            };
            let mime = header("Content-Type");
            let length = header("Content-Length").unwrap().parse::<usize>().unwrap();
            let mut bytes = vec![0; length];
            socket.read_exact(&mut bytes).await.unwrap();
            socket
                .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
                .await
                .unwrap();
            (mime, bytes)
        });
        let fields = declared
            .map(|value| json!([{"name":"Content-Type","value":value}]))
            .unwrap_or(json!([]));
        let input: RequestInput =
            serde_json::from_value(json!({"url":url,"method":"POST","body":body,"headers":fields}))
                .unwrap();
        let options: Options =
            serde_json::from_value(json!({"url":url,"count":1,"concurrency":1,"intervalMs":1000}))
                .unwrap();
        let exchange = Exchange::new(&input, "").unwrap();
        let target = source::from_exchange(&options, &exchange, directory.path(), None)
            .await
            .unwrap();
        measure(&options, &target, |s| {
            assert_eq!(s.status, Some(204));
            Ok(())
        })
        .await
        .unwrap();
        let (mime, bytes) = receiver.await.unwrap();
        assert_eq!(mime.as_deref(), expected_type);
        assert_eq!(bytes, expected_body.as_bytes());
    }
}

#[tokio::test]
async fn overload_in_the_baseline_stops_the_entire_comparison() {
    for status in [429, 503] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/busy", listener.local_addr().unwrap());
        let hits = Arc::new(AtomicUsize::new(0));
        let count = Arc::clone(&hits);
        let server = tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(socket.read_u8().await.unwrap());
                }
                count.fetch_add(1, Ordering::SeqCst);
                socket.write_all(format!("HTTP/1.1 {status} Busy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
            }
        });
        let options: Options = serde_json::from_value(serde_json::json!({
          "url":url, "count":6,"compare":true,"concurrency":3,"intervalMs":0
        }))
        .unwrap();
        let mut samples = Vec::new();
        measure(&options, &options.target().unwrap(), |s| {
            samples.push(s);
            Ok(())
        })
        .await
        .unwrap();
        server.abort();
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        assert_eq!(samples.len(), 1);
        assert_eq!(samples[0].status, Some(status));
        assert!(matches!(samples[0].group, Group::Baseline));
    }
}

#[tokio::test]
async fn compares_serial_and_three_concurrent_exchanges_under_one_six_request_budget() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/item", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let active = Arc::new(AtomicUsize::new(0));
        let mut tasks = Vec::new();
        for _ in 0..6 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let active = Arc::clone(&active);
            tasks.push(tokio::spawn(async move {
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(socket.read_u8().await.unwrap());
                }
                assert!(
                    String::from_utf8(request)
                        .unwrap()
                        .to_lowercase()
                        .contains("x-measure-example: compare")
                );
                let overlap = active.fetch_add(1, Ordering::SeqCst) + 1;
                tokio::time::sleep(Duration::from_millis(100)).await;
                socket
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .await
                    .unwrap();
                active.fetch_sub(1, Ordering::SeqCst);
                overlap
            }));
        }
        let mut overlaps = Vec::new();
        for task in tasks {
            overlaps.push(task.await.unwrap());
        }
        overlaps
    });
    let options: Options = serde_json::from_value(serde_json::json!({
        "url":url, "count":6, "compare":true,"concurrency":3,"intervalMs":0,
        "headers":[{"name":"X-Measure-Example","value":"compare"}]
    }))
    .unwrap();
    let mut samples = Vec::new();
    measure(&options, &options.target().unwrap(), |sample| {
        samples.push(sample);
        Ok(())
    })
    .await
    .unwrap();
    let overlaps = server.await.unwrap();
    assert_eq!(&overlaps[..3], &[1, 1, 1]);
    assert_eq!(overlaps[3..].iter().max(), Some(&3));
    assert_eq!(samples.len(), 6);
    assert_eq!(samples.iter().map(|s| s.peak_in_flight).max(), Some(3));
    assert!(
        samples[..3]
            .iter()
            .all(|s| matches!(s.group, Group::Baseline))
    );
    assert!(
        samples[3..]
            .iter()
            .all(|s| matches!(s.group, Group::Concurrent))
    );
    assert!(
        samples
            .iter()
            .all(|s| s.status == Some(200) && s.elapsed_ms >= 90.0 && s.error.is_none())
    );
}

#[tokio::test]
async fn fills_a_free_slot_while_an_earlier_response_is_still_pending() {
    use tokio::sync::Notify;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/items", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let release = Arc::new(Notify::new());
        let mut replies = tokio::task::JoinSet::new();
        for i in 0..3 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let release = Arc::clone(&release);
            replies.spawn(async move {
                let mut headers = Vec::new();
                while !headers.ends_with(b"\r\n\r\n") {
                    headers.push(socket.read_u8().await.unwrap());
                }
                if i == 0 {
                    release.notified().await;
                } else if i == 2 {
                    release.notify_one();
                }
                socket
                    .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
                    .await
                    .unwrap();
            });
        }
        while let Some(done) = replies.join_next().await {
            done.unwrap();
        }
    });
    let options: Options = serde_json::from_value(serde_json::json!({
        "url": url, "count": 3, "concurrency": 2, "intervalMs": 0
    }))
    .unwrap();
    let target = options.target().unwrap();
    tokio::time::timeout(
        Duration::from_secs(8),
        measure(&options, &target, |s| {
            assert_eq!(s.status, Some(204));
            Ok(())
        }),
    )
    .await
    .expect("the third request must start before the first finishes")
    .unwrap();
    server.await.unwrap();
}

#[test]
fn accepts_explicit_limits_and_fractional_second_spacing() {
    let target = |count: usize, concurrency: usize, interval: u64| {
        serde_json::from_value::<Options>(serde_json::json!({
            "url": "http://example.test", "count": count, "concurrency": concurrency, "intervalMs": interval
        })).unwrap().target().is_ok()
    };
    assert!(target(600, 32, 60000));
    assert!(target(61, 11, 25));
    assert!(target(1, 1, 0));
    assert!(!target(0, 1, 0));
    assert!(!target(601, 32, 0));
    assert!(!target(600, 33, 0));
    assert!(!target(600, 32, 60001));
}

#[tokio::test]
async fn executes_more_than_sixty_requests_and_overlaps_eleven_on_a_slow_endpoint() {
    use tokio::sync::Barrier;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/slow", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let first_eleven = Arc::new(Barrier::new(11));
        let mut replies = tokio::task::JoinSet::new();
        for index in 0..61 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let first_eleven = Arc::clone(&first_eleven);
            replies.spawn(async move {
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(socket.read_u8().await.unwrap());
                }
                if index < 11 {
                    first_eleven.wait().await;
                }
                socket
                    .write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n")
                    .await
                    .unwrap();
            });
        }
        while let Some(done) = replies.join_next().await {
            done.unwrap();
        }
    });
    let options: Options = serde_json::from_value(serde_json::json!({
        "url": url, "count": 61, "concurrency": 11, "intervalMs": 0
    }))
    .unwrap();
    let (mut count, mut peak) = (0, 0);
    let target = options.target().unwrap();
    tokio::time::timeout(
        Duration::from_secs(30),
        measure(&options, &target, |s| {
            assert_eq!(s.status, Some(204));
            count += 1;
            peak = peak.max(s.peak_in_flight);
            Ok(())
        }),
    )
    .await
    .unwrap()
    .unwrap();
    server.await.unwrap();
    assert_eq!((count, peak), (61, 11));
}
