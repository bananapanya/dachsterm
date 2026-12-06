use serde_json::Value;
use std::error::Error;

#[cfg(any(feature = "yaml-org", feature = "yaml-saphyr"))]
fn check_yaml<E: std::fmt::Debug>(parse: impl Fn(&str) -> Result<Value, E>) {
    let api = parse(std::hint::black_box(
        "openapi: 3.1.0\ncomponents:\n  responses:\n    ok: &ok {description: 성공}\npaths:\n  /pets:\n    get:\n      responses:\n        '200': *ok",
    )).unwrap();
    assert_eq!(
        api["paths"]["/pets"]["get"]["responses"]["200"]["description"],
        "성공"
    );
    assert!(parse("paths: [").is_err());
}

fn main() -> Result<(), Box<dyn Error>> {
    // Keep the common JSON parsing and validation path in every measured executable.
    let json: Value = serde_json::from_str(std::hint::black_box(r#"{"rows":[{"id":7}]}"#))?;
    assert_eq!(json.pointer("/rows/0/id"), Some(&Value::from(7)));

    #[cfg(feature = "http2")]
    tokio::runtime::Builder::new_current_thread()
        .build()?
        .block_on(http2())?;
    #[cfg(feature = "yaml-org")]
    check_yaml(|text| yaml_serde::from_str(text));
    #[cfg(feature = "yaml-saphyr")]
    check_yaml(|text| serde_saphyr::from_str(text));
    #[cfg(feature = "histogram")]
    {
        let mut histogram = hdrhistogram::Histogram::<u64>::new(3)?;
        for latency in 1..=100 {
            histogram.record(latency)?;
        }
        assert_eq!(histogram.value_at_quantile(0.99), 99);
    }
    #[cfg(feature = "certificate")]
    {
        let identity = rcgen::generate_simple_self_signed(vec!["localhost".into()])?;
        assert!(!identity.cert.der().is_empty());
        assert!(!identity.signing_key.public_key_raw().is_empty());
    }
    #[cfg(feature = "pfx")]
    check_pfx()?;
    #[cfg(feature = "jsonpath")]
    {
        let path = serde_json_path::JsonPath::parse(std::hint::black_box("$.rows[?@.id == 7].id"))?;
        assert_eq!(path.query(&json).exactly_one()?, &Value::from(7));
    }
    #[cfg(feature = "xpath")]
    {
        let xml = sxd_document::parser::parse("<items><item id='7'/></items>")?;
        let doc = xml.as_document();
        let value = sxd_xpath::evaluate_xpath(&doc, "string(/items/item/@id)")?;
        assert_eq!(value.string(), "7");
    }
    println!("ok");
    Ok(())
}

#[cfg(feature = "http2")]
async fn http2() -> Result<(), Box<dyn Error>> {
    let (client_io, server_io) = tokio::io::duplex(4096);
    let server = async move {
        let mut connection = h2::server::handshake(server_io).await?;
        let (request, mut respond) = connection
            .accept()
            .await
            .ok_or("missing HTTP/2 request")??;
        assert_eq!(request.uri().path(), "/sample");
        respond.send_response(http::Response::builder().status(204).body(())?, true)?;
        drop(respond);
        drop(request);
        while let Some(next) = connection.accept().await {
            next?;
        }
        Ok::<_, Box<dyn Error>>(())
    };
    let client = async move {
        let (sender, connection) = h2::client::handshake(client_io).await?;
        let driver = tokio::spawn(connection);
        let mut sender = sender.ready().await?;
        let request = http::Request::get("http://localhost/sample").body(())?;
        let (reply, _) = sender.send_request(request, true)?;
        assert_eq!(reply.await?.status(), 204);
        drop(sender);
        driver.await??;
        Ok::<_, Box<dyn Error>>(())
    };
    tokio::try_join!(server, client)?;
    Ok(())
}

#[cfg(feature = "pfx")]
fn check_pfx() -> Result<(), Box<dyn Error>> {
    use p12_keystore::{KeyStore, KeyStoreEntry, Pkcs12ImportPolicy};
    use std::io::Read;

    let mut bytes = Vec::new();
    std::io::stdin().take(65536).read_to_end(&mut bytes)?;
    let password = std::env::var("AP_PROBE_PFX_PASSWORD")?;
    assert!(KeyStore::from_pkcs12(&bytes, "", Pkcs12ImportPolicy::Strict).is_err());
    let keys = KeyStore::from_pkcs12(&bytes, &password, Pkcs12ImportPolicy::Strict)?;
    let Some(KeyStoreEntry::PrivateKeyChain(chain)) = keys.entry("probe") else {
        return Err("PFX identity missing".into());
    };
    assert!(!chain.key().as_der().is_empty());
    assert_eq!(chain.certs().len(), 1);
    Ok(())
}
