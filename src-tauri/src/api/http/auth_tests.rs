use super::{
    tests::{input, jar, listener, reply, request},
    *,
};
use serde_json::json;

#[tokio::test]
async fn soap_request_resolves_ws_security_and_receives_a_fault_on_the_wire() {
    use crate::api::vars::{Binding, Bindings, prepare};
    let (url, server) = listener().await;
    let secret = uuid::Uuid::new_v4().to_string();
    let expected = secret.clone();
    let handle = tokio::spawn(async move {
        let (mut socket, _) = server.accept().await.unwrap();
        let (headers, body) = request(&mut socket).await;
        assert!(headers.contains("soapaction: \"urn:quote\""));
        assert!(headers.contains("content-type: text/xml; charset=utf-8"));
        let body = std::str::from_utf8(&body).unwrap();
        assert_eq!(crate::api::soap::operation(body).as_deref(), Some("Quote"));
        let envelope = roxmltree::Document::parse(body).unwrap();
        assert_eq!(
            envelope
                .descendants()
                .find(|n| n.tag_name().name() == "Password")
                .unwrap()
                .text(),
            Some(expected.as_str())
        );
        reply(&mut socket,"500 Internal Server Error","Content-Type: text/xml\r\n",br#"<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>Missing SKU</faultstring></s:Fault></s:Body></s:Envelope>"#).await;
    });
    let dir = tempfile::tempdir().unwrap();
    let req = input(
        json!({"url":url,"method":"POST","soap":{"version":"1.1","username":"catalog","security":"text","passwordVariable":"auth","action":"urn:quote"},
    "body":{"type":"xml","text":"<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\"><s:Body><Quote/></s:Body></s:Envelope>"}}),
    );
    let vars = Bindings::from([(
        "auth".to_owned(),
        Binding {
            value: secret.clone(),
            source: "environment".into(),
            secret: true,
        },
    )]);
    let (req, auth) = prepare(vars, req, zeroize::Zeroizing::default(), dir.path()).unwrap();
    let response = HttpEngine::default()
        .send(req, &auth, &jar(dir.path()), dir.path(), None)
        .await
        .unwrap();
    handle.await.unwrap();
    assert_eq!(response.status, 500);
    assert_eq!(response.sent.body, MASK);
    assert!(!serde_json::to_string(&response).unwrap().contains(&secret));
    let xml = String::from_utf8(STANDARD.decode(response.body_base64).unwrap()).unwrap();
    assert_eq!(
        crate::api::extraction::xml::Document::parse(&xml)
            .unwrap()
            .first("//Fault/faultstring")
            .as_deref(),
        Some("Missing SKU")
    );
}

#[tokio::test]
async fn matching_pem_and_pfx_credentials_complete_mutual_tls() {
    use super::identity::{Binding, Format};
    use p12_keystore::{KeyStore, KeyStoreEntry, PrivateKey, PrivateKeyChain};
    use std::{fs, sync::Arc};
    use suppaftp::tokio_rustls::{
        TlsAcceptor,
        rustls::{self, RootCertStore, ServerConfig, pki_types::PrivatePkcs8KeyDer},
    };
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let client = rcgen::generate_simple_self_signed(vec!["client.local".into()]).unwrap();
    let server = rcgen::generate_simple_self_signed(vec!["127.0.0.1".into()]).unwrap();
    fs::write(root.join("ca.pem"), server.cert.pem()).unwrap();
    fs::write(root.join("client.pem"), client.cert.pem()).unwrap();
    fs::write(root.join("key.pem"), client.signing_key.serialize_pem()).unwrap();
    let password = uuid::Uuid::new_v4().to_string();
    let mut pfx = KeyStore::new();
    let chain = PrivateKeyChain::new(
        "client",
        PrivateKey::from_der(&client.signing_key.serialize_der()).unwrap(),
        [p12_keystore::Certificate::from_der(client.cert.der()).unwrap()],
    );
    pfx.add_entry("client", KeyStoreEntry::PrivateKeyChain(chain));
    fs::write(
        root.join("client.pfx"),
        pfx.writer(&password).write().unwrap(),
    )
    .unwrap();
    let mut roots = RootCertStore::empty();
    roots.add(client.cert.der().clone()).unwrap();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let verify = rustls::server::WebPkiClientVerifier::builder_with_provider(
        Arc::new(roots),
        provider.clone(),
    )
    .build()
    .unwrap();
    let cfg = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_client_cert_verifier(verify)
        .with_single_cert(
            vec![server.cert.der().clone()],
            PrivatePkcs8KeyDer::from(server.signing_key.serialize_der()).into(),
        )
        .unwrap();
    let accept = TlsAcceptor::from(Arc::new(cfg));
    let (base, listener) = listener().await;
    let url = base.replace("http:", "https:");
    let handler = tokio::spawn(async move {
        for _ in 0..2 {
            let (sock, _) = listener.accept().await.unwrap();
            let mut tls = accept.accept(sock).await.unwrap();
            assert_eq!(
                tls.get_ref().1.peer_certificates().unwrap()[0],
                *client.cert.der()
            );
            request(&mut tls).await;
            reply(&mut tls, "200 OK", "Connection: close\r\n", b"").await;
        }
    });
    let engine = HttpEngine::default();
    for (file, format) in [("client.pem", Format::Pem), ("client.pfx", Format::Pfx)] {
        let mut wire =
            input(json!({"method":"GET","url":url,"settings":{"cookies":false,"caFile":"ca.pem"}}));
        wire.settings.client_certificates = vec![Binding {
            host: "127.0.0.1".into(),
            certificate: root.join(file).to_str().unwrap().into(),
            key: root.join("key.pem").to_str().unwrap().into(),
            format,
            password_variable: String::new(),
            password: zeroize::Zeroizing::new(password.clone()),
        }];
        let response = engine
            .send(wire, "", &jar(&root), &root, None)
            .await
            .unwrap();
        assert_eq!(response.status, 200);
    }
    handler.await.unwrap();
}

#[tokio::test]
async fn digest_challenge_uses_the_actual_method_and_uri_and_masks_the_response() {
    for algorithm in ["MD5", "SHA-256"] {
        let (url, server) = listener().await;
        let secret = uuid::Uuid::new_v4().to_string();
        let expected = secret.clone();
        let handler = tokio::spawn(async move {
            let (mut first, _) = server.accept().await.unwrap();
            let (headers, _) = request(&mut first).await;
            assert!(!headers.contains("authorization:"));
            reply(&mut first,"401 Unauthorized",&format!("Connection: close\r\nWWW-Authenticate: Digest realm=\"test\", nonce=\"key\", algorithm={algorithm}, qop=\"auth\"\r\n"),b"").await;
            let (mut second, _) = server.accept().await.unwrap();
            let (headers, _) = request(&mut second).await;
            let header = headers
                .lines()
                .find_map(|v| v.strip_prefix("authorization: "))
                .unwrap();
            let auth: digest_auth::AuthorizationHeader = header.parse().unwrap();
            assert_eq!(auth.uri, "/test?x=3");
            let mut ctx = digest_auth::AuthContext::new_with_method(
                "user",
                expected.as_str(),
                auth.uri.as_str(),
                None::<&[u8]>,
                digest_auth::HttpMethod::PATCH,
            );
            ctx.cnonce = auth.cnonce.as_deref().map(Into::into);
            let mut expected = auth.clone();
            expected.digest(&ctx);
            assert_eq!(auth.response, expected.response);
            reply(&mut second, "200 OK", "", b"").await;
        });
        let root = tempfile::tempdir().unwrap();
        let wire = input(
            json!({"method":"PATCH","url":format!("{url}/test?x=3"),"settings":{"cookies":false},"auth":{"type":"digest","username":"user"}}),
        );
        let res = HttpEngine::default()
            .send(wire, &secret, &jar(root.path()), root.path(), None)
            .await
            .unwrap();
        assert_eq!(
            res.timeline.iter().map(|h| h.status).collect::<Vec<_>>(),
            [401, 200]
        );
        assert!(
            res.sent
                .headers
                .iter()
                .any(|h| h.name == "authorization" && h.value == MASK)
        );
        handler.await.unwrap();
    }
}

#[tokio::test]
async fn oauth_grants_refresh_cache_and_never_return_token_endpoint_contents() {
    for grant in ["clientCredentials", "password"] {
        let (url, server) = listener().await;
        let token = uuid::Uuid::new_v4().to_string();
        let expected = token.clone();
        let handle = tokio::spawn(async move {
            for path in ["/token", "/api", "/api", "/token"] {
                let (mut socket, _) = server.accept().await.unwrap();
                let (head, body) = request(&mut socket).await;
                if path == "/token" {
                    assert!(head.starts_with("POST /token "));
                    assert!(head.contains("authorization: Basic "));
                    let rows = String::from_utf8(body).unwrap();
                    assert!(rows.contains(if grant == "password" {
                        "grant_type=password"
                    } else {
                        "grant_type=client_credentials"
                    }));
                    assert_eq!(rows.contains("password="), grant == "password");
                    reply(
                        &mut socket,
                        "200 OK",
                        "Connection: close\r\n",
                        json!({"access_token":expected,"token_type":"Bearer","expires_in":120})
                            .to_string()
                            .as_bytes(),
                    )
                    .await;
                } else {
                    assert!(head.starts_with("GET /api "));
                    assert!(head.contains(&format!("authorization: Bearer {expected}")));
                    reply(&mut socket, "200 OK", "Connection: close\r\n", b"welcome").await;
                }
            }
        });
        let secret = uuid::Uuid::new_v4().to_string();
        let root = tempfile::tempdir().unwrap();
        let cookies = jar(root.path());
        let engine = HttpEngine::default();
        let make = || {
            input(
                json!({"url":format!("{url}/api"),"method":"GET","settings":{"cookies":false},"auth":{"type":"oauth2","grant":grant,"clientId":"app","tokenUrl":format!("{url}/token"),"scope":"read", "username":"user","resourcePassword":secret}}),
            )
        };
        for _ in 0..2 {
            let res = engine
                .send(make(), &secret, &cookies, root.path(), None)
                .await
                .unwrap();
            assert!(
                res.oauth
                    .as_ref()
                    .unwrap()
                    .expires_in
                    .is_some_and(|n| n > 0)
            );
            let public = serde_json::to_string(&res).unwrap();
            assert!(!public.contains(&secret) && !public.contains(&token));
        }
        let renewed = engine
            .oauth_token(&make(), &secret, &cookies, root.path(), true)
            .await
            .unwrap();
        assert_eq!(*renewed.value, token);
        handle.await.unwrap();
    }
}
