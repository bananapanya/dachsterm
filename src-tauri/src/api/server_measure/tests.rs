use super::*;
use std::{
    cell::RefCell,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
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
          "url":url, "count":6,"compare":true,"concurrency":3,"intervalMs":1000
        }))
        .unwrap();
        let samples = RefCell::new(Vec::new());
        measure(&options, &options.target().unwrap(), |s| {
            samples.borrow_mut().push(s);
            Ok(())
        })
        .await
        .unwrap();
        server.abort();
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        let samples = samples.into_inner();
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
        "url":url, "count":6, "compare":true,"concurrency":3,"intervalMs":1000,
        "headers":[{"name":"X-Measure-Example","value":"compare"}]
    }))
    .unwrap();
    let samples = RefCell::new(Vec::new());
    measure(&options, &options.target().unwrap(), |sample| {
        samples.borrow_mut().push(sample);
        Ok(())
    })
    .await
    .unwrap();
    let overlaps = server.await.unwrap();
    assert_eq!(&overlaps[..3], &[1, 1, 1]);
    assert_eq!(overlaps[3..].iter().max(), Some(&3));
    let samples = samples.into_inner();
    assert_eq!(samples.len(), 6);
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
