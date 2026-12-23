use super::{
    tests::{input, jar, listener, plain, reply, request},
    *,
};
use async_compression::tokio::bufread::{BrotliEncoder, GzipEncoder, ZlibEncoder};
use hyper::body::Bytes;
use serde_json::json;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};

#[tokio::test]
async fn alpn_uses_h2_and_http1_override_gets_a_separate_connection() {
    use suppaftp::tokio_rustls::{
        TlsAcceptor,
        rustls::{ServerConfig, crypto::ring, pki_types::PrivatePkcs8KeyDer},
    };
    let identity = rcgen::generate_simple_self_signed(vec!["localhost".into()]).unwrap();
    let key = PrivatePkcs8KeyDer::from(identity.signing_key.serialize_der());
    let mut cfg = ServerConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![identity.cert.der().clone()], key.into())
        .unwrap();
    cfg.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    let tls = TlsAcceptor::from(Arc::new(cfg));
    let (base, server) = listener().await;
    let url = format!("{}/resource?q=1", base.replace("http:", "https:"));
    let handler = tokio::spawn(async move {
        let (socket, _) = server.accept().await.unwrap();
        let h2stream = tls.accept(socket).await.unwrap();
        assert_eq!(h2stream.get_ref().1.alpn_protocol(), Some(&b"h2"[..]));
        let mut h2conn = h2::server::handshake(h2stream).await.unwrap();
        let (req, mut respond) = h2conn.accept().await.unwrap().unwrap();
        assert_eq!(req.uri().scheme_str(), Some("https"));
        assert_eq!(req.uri().authority().unwrap().as_str(), "vhost.example");
        assert_eq!(
            req.uri().path_and_query().unwrap().as_str(),
            "/resource?q=1"
        );
        let mut response = respond
            .send_response(hyper::Response::new(()), false)
            .unwrap();
        response.send_data(Bytes::from_static(b"h2"), true).unwrap();
        // Drive h2 while accepting the next TLS connection. Leave it reusable.
        let (socket, _) = tokio::select! {
            s = server.accept() => s.unwrap(),
            req = h2conn.accept() => panic!("HTTP/1.1 override reused h2: {req:?}"),
        };
        let mut h1 = tls.accept(socket).await.unwrap();
        assert_eq!(h1.get_ref().1.alpn_protocol(), Some(&b"http/1.1"[..]));
        let (head, _) = request(&mut h1).await;
        assert!(head.starts_with("GET /resource?q=1 HTTP/1.1"));
        reply(&mut h1, "200 OK", "", b"h1").await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let engine = HttpEngine::default();
    for (version, wire, bytes) in [("auto", "HTTP/2", "h2"), ("http1", "HTTP/1.1", "h1")] {
        let req = input(json!({"method":"GET","url":url,
            "headers":[{"name":"Host","value":"vhost.example"}],
            "settings":{"verifyTls":false,"httpVersion":version}}));
        let r = engine
            .send(req, "", &jar(tmp.path()), tmp.path(), None)
            .await
            .unwrap();
        assert_eq!(r.timeline[0].http_version, wire);
        assert_eq!(plain(&r), bytes.as_bytes());
    }
    handler.await.unwrap();
}

#[tokio::test]
async fn both_proxy_protocols_forward_an_unresolvable_destination_and_isolate_auth() {
    for kind in ["http", "socks5"] {
        let (_, proxy) = listener().await;
        let port = proxy.local_addr().unwrap().port();
        let handler = tokio::spawn(async move {
            let (mut io, _) = proxy.accept().await.unwrap();
            if kind == "http" {
                let (head, _) = request(&mut io).await;
                assert!(head.starts_with("CONNECT api.invalid:8080 HTTP/1.1"));
                assert!(head.contains("Proxy-Authorization: Basic "));
                io.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
            } else {
                let mut methods = [0; 4];
                io.read_exact(&mut methods).await.unwrap();
                assert_eq!(methods, [5, 2, 0, 2]);
                io.write_all(&[5, 2]).await.unwrap();
                let mut login = [0; 5];
                io.read_exact(&mut login).await.unwrap();
                assert_eq!(&login, b"\x01\x01u\x01p");
                io.write_all(&[1, 0]).await.unwrap();
                let mut dest = [0; 18];
                io.read_exact(&mut dest).await.unwrap();
                assert_eq!(&dest[..5], &[5, 1, 0, 3, 11]);
                assert_eq!(&dest[5..16], b"api.invalid");
                assert_eq!(&dest[16..], &8080u16.to_be_bytes());
                io.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.unwrap();
            }
            let (head, _) = request(&mut io).await;
            assert!(!head.to_ascii_lowercase().contains("proxy-authorization"));
            assert!(head.starts_with("GET /check HTTP/1.1"));
            reply(&mut io, "200 OK", "", b"via proxy").await;
        });
        let tmp = tempfile::tempdir().unwrap();
        let req = input(json!({"method":"GET","url":"http://api.invalid:8080/check",
            "settings":{"proxy":{"kind":kind,"host":"127.0.0.1","port":port,"username":"u","password":"p"}}}));
        let r = HttpEngine::default()
            .send(req, "", &jar(tmp.path()), tmp.path(), None)
            .await
            .unwrap();
        handler.await.unwrap();
        assert_eq!(plain(&r), b"via proxy");
        assert_eq!(r.timeline[0].dns_ms, None);
    }
}

#[tokio::test]
async fn decodes_supported_responses_and_limits_expansion_before_replacing_a_file() {
    let tmp = tempfile::tempdir().unwrap();
    let data = vec![b'a'; 40_000];
    let dest = tmp.path().join("saved");
    for coding in ["gzip", "deflate", "br"] {
        let source = BufReader::new(data.as_slice());
        let mut wire = vec![];
        match coding {
            "gzip" => GzipEncoder::new(source).read_to_end(&mut wire).await,
            "deflate" => ZlibEncoder::new(source).read_to_end(&mut wire).await,
            _ => BrotliEncoder::new(source).read_to_end(&mut wire).await,
        }
        .unwrap();
        let (url, socket) = listener().await;
        let handler = tokio::spawn(async move {
            for _ in 0..3 {
                let (mut io, _) = socket.accept().await.unwrap();
                request(&mut io).await;
                reply(
                    &mut io,
                    "200 OK",
                    &format!("Content-Encoding: {coding}\r\nConnection: close\r\n"),
                    &wire,
                )
                .await;
            }
        });
        for (limit, path) in [(50_000, None), (17, None), (17, Some(dest.as_path()))] {
            let req =
                input(json!({"method":"GET","url":url,"settings":{"maxResponseBytes":limit}}));
            std::fs::write(&dest, b"keep").unwrap();
            let r = HttpEngine::default()
                .send(req, "", &jar(tmp.path()), tmp.path(), path)
                .await;
            if path.is_some() {
                assert_eq!(
                    r.err().unwrap(),
                    crate::ui_text::MessageKey::NATIVE_API_HTTP_DECODE_LIMIT.text()
                );
                assert_eq!(std::fs::read(&dest).unwrap(), b"keep");
            } else {
                let r = r.unwrap();
                assert!(r.decoded);
                assert_eq!(r.truncated, limit < data.len());
                assert_eq!(plain(&r), data[..limit.min(data.len())]);
            }
        }
        handler.await.unwrap();
    }
}

#[tokio::test]
async fn bodyless_requests_send_no_framing_and_an_unfollowable_location_is_the_response() {
    let (base, server) = listener().await;
    let handler = tokio::spawn(async move {
        let (mut socket, _) = server.accept().await.unwrap();
        for method in ["DELETE", "OPTIONS"] {
            let (head, body) = request(&mut socket).await;
            assert!(head.starts_with(&format!("{method} /item HTTP/1.1")));
            let head = head.to_ascii_lowercase();
            assert!(!head.contains("transfer-encoding") && !head.contains("content-length"));
            assert!(body.is_empty());
            reply(&mut socket, "204 No Content", "", &[]).await;
        }
        let (head, _) = request(&mut socket).await;
        assert!(head.to_ascii_lowercase().contains("content-length: 0"));
        reply(
            &mut socket,
            "302 Found",
            "Location: myapp://callback?code=7\r\n",
            b"moved",
        )
        .await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let engine = HttpEngine::default();
    for method in ["DELETE", "OPTIONS"] {
        let req = input(json!({"method":method,"url":format!("{base}/item")}));
        let r = engine
            .send(req, "", &jar(tmp.path()), tmp.path(), None)
            .await
            .unwrap();
        assert_eq!(r.status, 204);
    }
    let req = input(json!({"method":"POST","url":format!("{base}/login")}));
    let r = engine
        .send(req, "", &jar(tmp.path()), tmp.path(), None)
        .await
        .unwrap();
    handler.await.unwrap();
    assert_eq!(r.status, 302);
    assert_eq!(plain(&r), b"moved");
    assert_eq!(r.timeline.len(), 1);
}
