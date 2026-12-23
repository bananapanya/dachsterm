use super::*;
use serde_json::{Value, json};
use std::fs;
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::TcpListener,
    sync::oneshot,
};

pub(super) async fn listener() -> (String, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    (
        format!("http://{}", listener.local_addr().unwrap()),
        listener,
    )
}
pub(super) async fn request<S: AsyncRead + Unpin>(stream: &mut S) -> (String, Vec<u8>) {
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        head.push(stream.read_u8().await.unwrap());
        assert!(head.len() < 32768);
    }
    let head = String::from_utf8(head).unwrap();
    let length = head
        .to_ascii_lowercase()
        .lines()
        .find_map(|h| {
            h.strip_prefix("content-length: ")
                .map(|n| n.parse::<usize>().unwrap())
        })
        .unwrap_or(0);
    let mut bytes = vec![0; length];
    stream.read_exact(&mut bytes).await.unwrap();
    (head, bytes)
}
pub(super) async fn reply<S: AsyncWrite + Unpin>(
    stream: &mut S,
    status: &str,
    headers: &str,
    bytes: &[u8],
) {
    stream
        .write_all(
            format!(
                "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\n\r\n",
                bytes.len()
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    stream.write_all(bytes).await.unwrap();
    stream.flush().await.unwrap();
}
pub(super) fn input(v: Value) -> RequestInput {
    serde_json::from_value(v).unwrap()
}
pub(super) fn jar(root: &Path) -> Cookies {
    Cookies::new(root.join("private"), "http-test".into())
}
pub(super) fn plain(response: &Response) -> Vec<u8> {
    STANDARD.decode(&response.body_base64).unwrap()
}

#[tokio::test]
async fn templates_reach_the_wire_and_extraction_reads_private_headers_before_masking() {
    use crate::api::{
        extraction,
        vars::{Binding, Bindings, prepare},
    };
    let (origin, listener) = listener().await;
    let key = uuid::Uuid::new_v4().to_string();
    let expected = key.clone();
    let handler = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let (head, body) = request(&mut socket).await;
        assert!(head.starts_with(&format!("POST /{expected} HTTP/1.1")));
        let nonce = head
            .lines()
            .find_map(|h| h.strip_prefix("x-nonce: "))
            .unwrap();
        assert_eq!(
            std::str::from_utf8(&body).unwrap(),
            format!("{expected}/{nonce}")
        );
        reply(
            &mut socket,
            "201 Created",
            &format!("X-Token: {expected}\r\nSet-Cookie: sid={expected}; HttpOnly\r\n"),
            br#"{"id":"saved"}"#,
        )
        .await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let input = input(
        json!({"method":"POST","url":"{{base}}/{{key}}", "settings":{"cookies":false},
            "headers":[{"name":"X-Nonce","value":"{{$uuid}}"}],"body":{"type":"text","text":"{{key}}/{{$uuid}}"},
            "extract":[{"source":"jsonPath","name":"saved","scope":"runtime","expression":"$.id"},
            {"source":"header","name":"token","scope":"runtime","expression":"x-token"},
            {"source":"cookie","name":"cookie","scope":"runtime","expression":"sid"}]
        }),
    );
    let bindings = Bindings::from([
        (
            "base".into(),
            Binding {
                value: origin,
                source: "environment".into(),
                secret: false,
            },
        ),
        (
            "key".into(),
            Binding {
                value: key.clone(),
                source: "environment".into(),
                secret: true,
            },
        ),
    ]);
    let (mut input, secret) = prepare(
        bindings,
        input,
        zeroize::Zeroizing::new(String::new()),
        tmp.path(),
    )
    .unwrap();
    let rules = std::mem::take(&mut input.extract);
    let res = HttpEngine::default()
        .send(input, &secret, &jar(tmp.path()), tmp.path(), None)
        .await
        .unwrap();
    handler.await.unwrap();
    assert_eq!(res.sent.url, "••••");
    assert_eq!(res.sent.body, "••••");
    assert!(!serde_json::to_string(&res).unwrap().contains(&key));
    let mut values = Vec::new();
    assert!(
        extraction::apply(&rules, &res, |_, v| {
            values.push(v.to_owned());
            Ok(())
        })
        .is_empty()
    );
    assert_eq!(values, ["saved", key.as_str(), key.as_str()]);
}

#[tokio::test]
async fn redirects_reuse_connections_apply_cookies_and_strip_origin_credentials() {
    let (origin, server) = listener().await;
    let (other, other_server) = listener().await;
    let secret = uuid::Uuid::new_v4().to_string();
    let expected = secret.clone();
    let handler = tokio::spawn(async move {
        let (mut socket, _) = server.accept().await.unwrap();
        let (head, body) = request(&mut socket).await;
        assert!(head.starts_with("POST /start HTTP/1.1"));
        assert!(head.contains(&format!("authorization: Bearer {expected}\r\n")));
        assert_eq!(body, b"n=a+b");
        reply(
            &mut socket,
            "302 Found",
            "Location: /same\r\nSet-Cookie: sid=abc; Path=/\r\n",
            &[],
        )
        .await;
        let (head, body) = request(&mut socket).await;
        assert!(head.starts_with("GET /same HTTP/1.1"));
        assert!(head.contains("cookie: sid=abc"));
        assert!(body.is_empty());
        reply(
            &mut socket,
            "307 Temporary Redirect",
            &format!("Location: {other}/target?access_token={expected}\r\n"),
            &[],
        )
        .await;
        let (mut dest, _) = other_server.accept().await.unwrap();
        let (head, _) = request(&mut dest).await;
        assert!(head.starts_with("GET /target HTTP/1.1"));
        assert!(!head.contains(&expected));
        assert!(!head.contains("authorization:"));
        reply(&mut dest, "200 OK", "Content-Type: text/plain\r\n", b"done").await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let response=HttpEngine::default().send(input(json!({"method":"POST","url":format!("{origin}/start"),"body":{"type":"form","rows":[{"name":"n","value":"a b"}]},"auth":{"type":"bearer"}})),&secret,&jar(tmp.path()),tmp.path(),None).await.unwrap();
    handler.await.unwrap();
    assert_eq!(plain(&response), b"done");
    assert_eq!(response.timeline.len(), 3);
    assert!(response.timeline[1].reused);
    assert_eq!(response.timeline[1].dns_ms, None);
    assert!(!serde_json::to_string(&response).unwrap().contains(&secret));
}

#[test]
fn redirects_never_replay_templated_secrets_to_other_origins() {
    use crate::api::vars::{Binding, Bindings, prepare};
    let tmp = tempfile::tempdir().unwrap();
    let bindings = Bindings::from([(
        "private".into(),
        Binding {
            value: "two words/é".into(),
            source: "environment".into(),
            secret: true,
        },
    )]);
    let req = input(json!({"method":"POST","url":"http://first.local/start",
        "body":{"type":"text","text":"{{private}}"},"headers":[{"name":"User-Agent","value":"{{private}}"}]}));
    let (req, secret) = prepare(
        bindings,
        req,
        zeroize::Zeroizing::new(String::new()),
        tmp.path(),
    )
    .unwrap();
    let mut exchange = request::Exchange::new(&req, &secret).unwrap();
    follow(&mut exchange, "/same", 307).unwrap();
    assert!(exchange.include_body);
    for status in [307, 308] {
        assert!(follow(&mut exchange, "https://other.local/forward", status).is_err());
    }
    assert!(
        follow(
            &mut exchange,
            "https://other.local/two%20words%2F%C3%A9",
            303
        )
        .is_err()
    );
    follow(
        &mut exchange,
        "https://other.local/path?tag=two+words%2F%C3%A9&public=keep",
        303,
    )
    .unwrap();
    assert!(!exchange.credentials && !exchange.include_body);
    assert_eq!(
        exchange.url.as_str(),
        "https://other.local/path?public=keep"
    );
    assert_eq!(
        req.masks.redact("/same?tag=two+words%2F%C3%A9".into()),
        "••••"
    );
}

#[tokio::test]
async fn a_cookie_row_adds_to_stored_cookies_and_replaces_one_of_the_same_name() {
    let tmp = tempfile::tempdir().unwrap();
    let req = input(json!({"method":"GET","url":"http://first.local/",
        "headers":[{"name":"Cookie","value":"theme=dark; sid=typed"}]}));
    let exchange = request::Exchange::new(&req, "").unwrap();
    let (built, _) = exchange
        .build(tmp.path(), Some("sid=stored; lang=ko".into()))
        .await
        .unwrap();
    assert_eq!(built.headers()["cookie"], "lang=ko; theme=dark; sid=typed");
}

fn follow(exchange: &mut request::Exchange<'_>, location: &str, status: u16) -> Result<()> {
    let location = hyper::header::HeaderValue::from_str(location).unwrap();
    let next = exchange.target(&location).unwrap();
    exchange.redirect(next, status)
}

#[test]
fn cross_origin_redirects_keep_server_made_signatures_and_drop_echoed_credentials() {
    let req = input(
        json!({"method":"GET","url":"http://first.local/start?token=typed-by-hand",
        "headers":[{"name":"X-Api-Token","value":"header-literal"}]}),
    );
    let mut exchange = request::Exchange::new(&req, "").unwrap();
    follow(
        &mut exchange,
        "https://cdn.local/file?X-Amz-Credential=a%2Fb&flag&X-Amz-Signature=ab%20cd&token=typed-by-hand&access_token=header-literal&q=a+b",
        302,
    )
    .unwrap();
    assert_eq!(
        exchange.url.as_str(),
        "https://cdn.local/file?X-Amz-Credential=a%2Fb&flag&X-Amz-Signature=ab%20cd&q=a+b"
    );
    for location in ["myapp://callback?code=1", "mailto:a@b.local", "http://"] {
        let location = hyper::header::HeaderValue::from_str(location).unwrap();
        assert!(exchange.target(&location).is_none());
    }
    let korean = hyper::header::HeaderValue::from_bytes("/경로".as_bytes()).unwrap();
    assert_eq!(
        exchange.target(&korean).unwrap().path(),
        "/%EA%B2%BD%EB%A1%9C"
    );
}

#[tokio::test]
async fn binary_and_multipart_uploads_read_collection_files_and_reject_escapes() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    fs::create_dir(root.join("data")).unwrap();
    fs::write(root.join("data/part.dat"), [0, 255, 15]).unwrap();
    let (base, server) = listener().await;
    let handler = tokio::spawn(async move {
        let (mut sock, _) = server.accept().await.unwrap();
        let (_, body) = request(&mut sock).await;
        assert_eq!(body, [0, 255, 15]);
        reply(&mut sock, "204 No Content", "", &[]).await;
        let (head, body) = request(&mut sock).await;
        assert!(head.contains("multipart/form-data; boundary="));
        assert!(body.windows(3).any(|b| b == [0, 255, 15]));
        assert!(String::from_utf8_lossy(&body).contains("filename=\"part.dat\""));
        reply(&mut sock, "201 Created", "", &[]).await;
    });
    let engine = HttpEngine::default();
    for body in [
        json!({"type":"binary","file":"data/part.dat"}),
        json!({"type":"multipart","rows":[{"name":"f","file":"data/part.dat"},{"name":"n","value":"text"}]}),
    ] {
        engine
            .send(
                input(json!({"method":"PUT","url":base,"body":body})),
                "",
                &jar(&root),
                &root,
                None,
            )
            .await
            .unwrap();
    }
    handler.await.unwrap();
    assert!(
        engine
            .send(
                input(
                    json!({"method":"POST","url":base,"body":{"type":"binary","file":"../outside"}})
                ),
                "",
                &jar(&root),
                &root,
                None
            )
            .await
            .is_err()
    );
}

#[tokio::test]
async fn caps_apply_to_the_preview_and_file_mode_writes_the_full_wire_body() {
    let src = vec![0x71; 65536];
    let bytes = src.clone();
    let (base, server) = listener().await;
    let handler = tokio::spawn(async move {
        for _ in 0..2 {
            let (mut sock, _) = server.accept().await.unwrap();
            let (head, _) = request(&mut sock).await;
            assert!(head.contains("accept-encoding: gzip, deflate, br"));
            reply(
                &mut sock,
                "200 OK",
                "Connection: close\r\nContent-Encoding: custom\r\n",
                &bytes,
            )
            .await;
        }
    });
    let tmp = tempfile::tempdir().unwrap();
    let out = tmp.path().join("out");
    for i in 0..2 {
        let dest = (i == 1).then_some(out.as_path());
        let r = HttpEngine::default()
            .send(
                input(json!({"method":"GET","url":base,"settings":{"maxResponseBytes":19}})),
                "",
                &jar(tmp.path()),
                tmp.path(),
                dest,
            )
            .await
            .unwrap();
        assert_eq!(plain(&r), src[..19]);
        assert!(r.truncated);
    }
    handler.await.unwrap();
    assert_eq!(fs::read(out).unwrap(), src);
}

#[tokio::test]
async fn timeout_and_cancellation_close_the_socket_and_preserve_the_destination() {
    let tmp = tempfile::tempdir().unwrap();
    let out = tmp.path().join("original");
    fs::write(&out, b"unchanged").unwrap();
    for cancel in [false, true] {
        let (base, server) = listener().await;
        let (tx, rx) = oneshot::channel();
        let handler = tokio::spawn(async move {
            let (mut sock, _) = server.accept().await.unwrap();
            request(&mut sock).await;
            sock.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2048\r\n\r\nfirst")
                .await
                .unwrap();
            tx.send(()).unwrap();
            let mut buf = [0; 1];
            assert!(matches!(sock.read(&mut buf).await, Ok(0) | Err(_)));
        });
        let req = input(
            json!({"method":"GET","url":base,"settings":{"timeoutMs":if cancel {30_000}else{1_000}}}),
        );
        let engine = HttpEngine::default();
        let cookies = jar(tmp.path());
        let mut send = Box::pin(engine.send(req, "", &cookies, tmp.path(), Some(&out)));
        tokio::select! {_ = rx => {},_ = &mut send => panic!("response completed early")}
        if cancel {
            // Windows directory entries may retain the size at creation while a
            // writer is open. Cancel after the temporary destination exists.
            let created = async {
                loop {
                    if fs::read_dir(tmp.path())
                        .unwrap()
                        .filter_map(|e| e.ok())
                        .any(|e| e.path() != out && e.file_type().is_ok_and(|ty| ty.is_file()))
                    {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            };
            tokio::select! {
                result=tokio::time::timeout(Duration::from_secs(5), created) => result.unwrap(),
                _ = &mut send => panic!("response completed early")
            }
            drop(send);
        } else {
            assert_eq!(
                send.await.err().unwrap(),
                Msg::NATIVE_API_HTTP_TIMEOUT.text()
            );
        }
        tokio::time::timeout(Duration::from_secs(5), handler)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(fs::read(&out).unwrap(), b"unchanged");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }
}

#[tokio::test]
async fn https_verifies_the_peer_accepts_an_explicit_ca_and_marks_unverified_requests() {
    use std::sync::Arc;
    use suppaftp::tokio_rustls::{
        TlsAcceptor,
        rustls::{ServerConfig, crypto::ring, pki_types::PrivatePkcs8KeyDer},
    };
    let identity = rcgen::generate_simple_self_signed(vec!["127.0.0.1".into()]).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    fs::write(root.join("ca.pem"), identity.cert.pem()).unwrap();
    let key = PrivatePkcs8KeyDer::from(identity.signing_key.serialize_der());
    let cfg = ServerConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![identity.cert.der().clone()], key.into())
        .unwrap();
    let accept = TlsAcceptor::from(Arc::new(cfg));
    let (base, server) = listener().await;
    let url = base.replace("http:", "https:");
    let handler = tokio::spawn(async move {
        let mut held_open = Vec::new();
        for _ in 0..3 {
            let (sock, _) = server.accept().await.unwrap();
            if let Ok(mut stream) = accept.accept(sock).await {
                request(&mut stream).await;
                reply(&mut stream, "200 OK", "", b"tls").await;
                held_open.push(stream);
            }
        }
    });
    let engine = HttpEngine::default();
    for (settings, ok, unverified) in [
        // The unverified connection is deliberately left idle. The next
        // request must perform a fresh, verified handshake to the same origin.
        (json!({"verifyTls":false}), true, true),
        (json!({}), false, false),
        (json!({"caFile":"ca.pem"}), true, false),
    ] {
        let result = engine
            .send(
                input(json!({"method":"GET","url":url,"settings":settings})),
                "",
                &jar(&root),
                &root,
                None,
            )
            .await;
        assert_eq!(result.is_ok(), ok);
        if let Err(error) = &result {
            // The reason names what is missing: a CA file for this private issuer.
            assert_eq!(*error, Msg::NATIVE_API_HTTP_TLS_ISSUER.text());
        }
        if let Ok(r) = result {
            assert_eq!(plain(&r), b"tls");
            assert_eq!(r.tls_unverified, unverified);
            let hop = &r.timeline[0];
            assert!(!hop.reused && hop.tls_version.is_some() && hop.certificate.is_some());
            assert!(
                hop.connect_ms > 0. && hop.tls_ms > 0. && hop.dns_ms.is_some_and(|ms| ms >= 0.)
            );
            assert!(hop.send_ms > 0. && hop.wait_ms > 0. && hop.download_ms >= 0.);
        }
    }
    handler.await.unwrap();
}

#[tokio::test]
async fn basic_header_and_query_api_keys_are_masked_without_rewriting_ordinary_query_values() {
    let root = tempfile::tempdir().unwrap();
    let secret = uuid::Uuid::new_v4().to_string();
    for auth in [
        json!({"type":"basic","username":"reader"}),
        json!({"type":"apiKey","location":"header","name":"X-Custom"}),
        json!({"type":"apiKey","location":"query","name":"custom"}),
    ] {
        let doc =
            input(json!({"method":"GET","url":"http://example.test/v1?flag&q=a%20b","auth":auth}));
        let exchange = Exchange::new(&doc, &secret).unwrap();
        let (req, sent) = exchange.build(root.path(), None).await.unwrap();
        let reported = serde_json::to_string(&sent).unwrap();
        assert!(!reported.contains(&secret));
        assert!(sent.url.contains("flag&q=a%20b"));
        match (auth["type"].as_str(), auth["location"].as_str()) {
            (Some("basic"), _) => {
                let encoded = STANDARD.encode(format!("reader:{secret}"));
                assert_eq!(
                    req.headers()[header::AUTHORIZATION],
                    format!("Basic {encoded}")
                );
                assert!(!reported.contains(&encoded));
            }
            (_, Some("header")) => assert_eq!(req.headers()["x-custom"], secret),
            _ => assert!(
                req.uri()
                    .query()
                    .unwrap()
                    .contains(&format!("custom={secret}"))
            ),
        }
    }
}

#[tokio::test]
async fn ambiguous_http_framing_is_rejected_before_connecting() {
    let root = tempfile::tempdir().unwrap();
    for headers in [
        json!([{"name":"Content-Length","value":"20"}]),
        json!([{"name":"content-length","value":"0"},{"name":"content-length","value":"0"}]),
        json!([{"name":"Transfer-Encoding","value":"chunked"}]),
        json!([{"name":"Example","value":"one\r\ntwo"}]),
    ] {
        let doc = input(json!({"method":"POST","url":"http://example.test/","headers":headers}));
        assert!(
            Exchange::new(&doc, "")
                .unwrap()
                .build(root.path(), None)
                .await
                .is_err()
        );
    }
}

#[tokio::test]
async fn cross_origin_307_keeps_a_post_body_and_uses_the_new_hosts_credentials() {
    let (base, server) = listener().await;
    let (target, destination) = listener().await;
    let target = target.replace("127.0.0.1", "localhost");
    let handler = tokio::spawn(async move {
        let (mut origin, _) = server.accept().await.unwrap();
        let (head, bytes) = request(&mut origin).await;
        assert!(head.contains("authorization: Bearer "));
        assert!(head.contains("x-origin-only:"));
        reply(
            &mut origin,
            "307 Temporary Redirect",
            &format!(
                "Location: {target}/next\r\nSet-Cookie: sid=origin; Path=/\r\nConnection: close\r\n"
            ),
            &[],
        )
        .await;
        let (mut other, _) = destination.accept().await.unwrap();
        let (head, again) = request(&mut other).await;
        assert!(head.starts_with("POST /next HTTP/1.1"));
        assert_eq!(again, bytes);
        assert!(head.contains("cookie: sid=destination"));
        assert!(
            !head.contains("authorization:")
                && !head.contains("x-origin-only:")
                && !head.contains("sid=origin")
        );
        reply(
            &mut other,
            "201 Processed",
            "Set-Cookie: another=hidden; Path=/\r\n",
            b"ok",
        )
        .await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let cookies = jar(tmp.path());
    cookies
        .store(
            &url::Url::parse("http://localhost/").unwrap(),
            vec!["sid=destination; Path=/".into()],
        )
        .await
        .unwrap();
    let res=HttpEngine::default().send(input(json!({"method":"POST","url":base,"auth":{"type":"bearer"},
        "headers":[{"name":"x-origin-only","value":"opaque"}],"body":{"type":"json","text":"{\"units\":5}"}})),
        &uuid::Uuid::new_v4().to_string(),&cookies,tmp.path(),None).await.unwrap();
    handler.await.unwrap();
    assert_eq!(res.reason, "Processed");
    assert!(!res.timeline[1].reused);
    assert!(!serde_json::to_string(&res).unwrap().contains("hidden"));
}
#[tokio::test]
async fn structured_credentials_are_masked_in_the_sent_view_for_each_form() {
    let root = tempfile::tempdir().unwrap();
    let secret = uuid::Uuid::new_v4().to_string();
    for body in [
        json!({"type":"form","rows":[{"name":"password","value":secret}]}),
        json!({"type":"multipart","rows":[{"name":"access_token","value":secret}]}),
        json!({"type":"json","text":json!({"objects":[{"apiKey":secret}]}).to_string()}),
    ] {
        let doc = input(json!({"method":"POST","url":"http://example.test/","body":body}));
        let (_, sent) = Exchange::new(&doc, "")
            .unwrap()
            .build(root.path(), None)
            .await
            .unwrap();
        assert!(!sent.body.contains(&secret));
    }
}

#[tokio::test]
async fn cookie_write_failure_returns_the_received_redirect_without_retrying_the_post() {
    let (url, server) = listener().await;
    let root = tempfile::tempdir().unwrap();
    let cookies = jar(root.path());
    cookies
        .header(&url::Url::parse(&url).unwrap())
        .await
        .unwrap();
    fs::create_dir_all(root.path().join("private/cookies.enc")).unwrap();
    let handler = tokio::spawn(async move {
        let (mut sock, _) = server.accept().await.unwrap();
        request(&mut sock).await;
        reply(
            &mut sock,
            "307 Temporary Redirect",
            "Location: /again\r\nSet-Cookie: sid=local; Path=/\r\nConnection: close\r\n",
            b"accepted",
        )
        .await;
    });
    let res = HttpEngine::default()
        .send(
            input(json!({"method":"POST","url":url})),
            "",
            &cookies,
            root.path(),
            None,
        )
        .await
        .unwrap();
    handler.await.unwrap();
    assert!(res.cookie_error.is_some());
    assert_eq!(res.timeline.len(), 1);
    assert_eq!(res.status, 307);
    assert_eq!(plain(&res), b"accepted");
}
