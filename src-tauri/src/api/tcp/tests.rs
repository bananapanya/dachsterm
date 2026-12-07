use super::*;
use codec::{Boundary, Framer, LengthFormat, hex};
use serde_json::json;

#[test]
fn frames_survive_split_prefixes_delimiters_and_coalesced_messages() {
    for spec in [
        Framing::Delimiter { hex: "0d0a".into() },
        Framing::Fixed { width: 3 },
        Framing::Length {
            width: 2,
            format: LengthFormat::Be,
            includes_header: false,
        },
        Framing::Length {
            width: 4,
            format: LengthFormat::Le,
            includes_header: true,
        },
        Framing::Length {
            width: 4,
            format: LengthFormat::Ascii,
            includes_header: true,
        },
    ] {
        let wire = spec.compile().unwrap();
        let mut bytes = wire.wrap(b"one".to_vec()).unwrap();
        bytes.extend(wire.wrap(b"two".to_vec()).unwrap());
        for chunk in 1..=bytes.len() {
            let mut framer = Framer::new(spec.compile().unwrap());
            let mut out = vec![];
            for part in bytes.chunks(chunk) {
                framer
                    .push(part, |m| {
                        out.push(m.to_vec());
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(out, vec![b"one", b"two"]);
            assert!(framer.complete());
        }
    }
    assert!(
        Framer::new(Boundary::Length(4, LengthFormat::Be, false))
            .push(&[0xff; 4], |_| Ok(()))
            .is_err()
    );
    assert!(hex("ace").is_err());
}

#[test]
fn record_byte_lengths_counts_defaults_and_signed_values_roundtrip() {
    let layout: Layout = serde_json::from_value(json!([
        {"name":"len","width":4,"kind":"total"},{"name":"count","width":2,"kind":"number"},
        {"name":"rows","kind":"group","countField":"count","fields":[{"name":"item","width":3}]},
        {"name":"amount","kind":"signed","width":4},{"name":"flags","kind":"binary","width":2}]))
    .unwrap();
    let values =
        json!({"count":"2","rows":[{"item":"한"},{"item":"글"}],"amount":"-2","flags":"00ff"});
    let bytes = layout::encode(&layout, &values, Encoding::EucKr).unwrap();
    assert_eq!(&bytes[..6], b"001802");
    assert_eq!(&bytes[12..16], b"-002");
    assert_eq!(
        layout::decode(&layout, &bytes, Encoding::EucKr).unwrap()["rows"],
        values["rows"]
    );
    let mut too_wide = values;
    too_wide["rows"][0]["item"] = json!("한글");
    assert!(layout::encode(&layout, &too_wide, Encoding::EucKr).is_err());
    assert!(Encoding::Ascii.encode("한").is_err());
    assert!(Encoding::EucKr.encode("뷁").is_err());
    assert!(Encoding::Cp949.encode("뷁").is_ok());
}

#[tokio::test]
async fn real_connection_and_mock_return_a_framed_response() {
    let spec = |config: Config| {
        Arc::new(Spec {
            context: Default::default(),
            capture: None,
            root: PathBuf::new(),
            selected: String::new(),
            path: String::new(),
            environment: String::new(),
            config,
            send_layout: None,
            receive_layout: None,
        })
    };
    let framing = Framing::Delimiter { hex: "0a".into() };
    let server = spec(Config {
        timeout_ms: 3000,
        framing: framing.clone(),
        rules: vec![Rule {
            kind: "regex".into(),
            pattern: "^hello$".into(),
            field: String::new(),
            mode: "text".into(),
            value: json!("world"),
        }],
        ..Default::default()
    });
    let log = Arc::new(Mutex::new(Log::default()));
    let (_tx, rx) = mpsc::channel(1);
    let task = tokio::spawn(session::run(server, Dialer::Local, rx, log.clone(), true));
    let port = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            let port = serde_json::to_value(log.lock().unwrap().page(0)).unwrap()["port"]
                .as_u64()
                .unwrap();
            if port != 0 {
                break port as u16;
            }
            tokio::task::yield_now().await
        }
    })
    .await
    .unwrap();
    let client = spec(Config {
        host: "127.0.0.1".into(),
        port,
        timeout_ms: 3000,
        framing,
        ..Default::default()
    });
    let client_log = Arc::new(Mutex::new(Log::default()));
    let (tx, rx) = mpsc::channel(1);
    let client_task = tokio::spawn(session::run(
        client,
        Dialer::Local,
        rx,
        client_log.clone(),
        false,
    ));
    let (response, done) = oneshot::channel();
    tx.send(Message {
        bytes: b"hello".to_vec(),
        secret: false,
        checks: vec![],
        response,
    })
    .await
    .unwrap();
    done.await.unwrap().unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        loop {
            let page = serde_json::to_value(client_log.lock().unwrap().page(0)).unwrap();
            if page["items"][1]["text"] == "world" {
                assert_eq!(page["items"][1]["replyTo"], 1);
                break;
            }
            tokio::task::yield_now().await
        }
    })
    .await
    .unwrap();
    drop(tx);
    client_task.await.unwrap().unwrap();
    task.abort();
    let _ = task.await;
}

#[test]
fn hex_slices_reject_partial_reads_and_fields_accept_group_paths() {
    assert_eq!(
        extract::hex_at(&[0x44, 0xAB, 0x01], "1:2")
            .unwrap()
            .as_deref(),
        Some("AB01")
    );
    assert_eq!(extract::hex_at(&[1], "1:2"), Ok(None));
    assert_eq!(extract::hex_at(&[1], "0:0"), Err(()));
    assert_eq!(
        extract::field(&json!({"list":[{"id":"001"}]}), "/list/0/id"),
        Some(&json!("001"))
    );
}
