//! HTTP over a single direct-tcpip channel. Only the loopback OpenSSH fixture is addressed.
use super::{Session, connect_with_config, disconnect, value};
use anyhow::{Result, ensure};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::Bytes;
use hyper::client::conn::{http1, http2};
use hyper::{Method, Request, StatusCode, Version};
use hyper_util::rt::{TokioExecutor, TokioIo};
use std::sync::Arc;
use std::time::Instant;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio_rustls::TlsConnector;
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, pem::PemObject};
use tokio_rustls::rustls::{ClientConfig, RootCertStore};

const BULK_BYTES: usize = 4 * 1024 * 1024;

enum Sender {
    Http1(http1::SendRequest<Full<Bytes>>),
    Http2(http2::SendRequest<Full<Bytes>>, &'static str),
}

impl Sender {
    async fn exchange(
        &mut self,
        method: Method,
        path: &str,
        sample: usize,
        body: Bytes,
    ) -> Result<(StatusCode, Bytes)> {
        let (version, uri) = match self {
            Self::Http1(_) => (Version::HTTP_11, path.to_string()),
            Self::Http2(_, origin) => (Version::HTTP_2, format!("{origin}{path}")),
        };
        let sample = sample.to_string();
        let mut request = Request::builder()
            .method(method)
            .uri(uri)
            .version(version)
            .header("x-probe-sample", &sample);
        if version == Version::HTTP_11 {
            request = request.header("host", "127.0.0.1:9080");
        }
        let request = request.body(Full::new(body))?;
        let response = match self {
            Self::Http1(connection) => connection.send_request(request).await?,
            Self::Http2(connection, _) => connection.send_request(request).await?,
        };
        ensure!(
            response.version() == version,
            "unexpected response protocol"
        );
        ensure!(
            response
                .headers()
                .get("x-probe-sample")
                .and_then(|v| v.to_str().ok())
                == Some(sample.as_str()),
            "response did not echo request ID"
        );
        let status = response.status();
        let body = Limited::new(response.into_body(), BULK_BYTES)
            .collect()
            .await
            .map_err(|_| anyhow::anyhow!("incomplete or oversized response"))?
            .to_bytes();
        Ok((status, body))
    }
}

// Each timing spans one request and its complete response on an established connection.
async fn samples(mut sender: Sender, label: &str) -> Result<()> {
    let mut latency = Vec::new();
    for sample in 0..=30 {
        let start = Instant::now();
        let (status, body) = sender
            .exchange(Method::GET, "/small", sample, Bytes::new())
            .await?;
        let elapsed = start.elapsed().as_secs_f64() * 1000.0;
        ensure!(status == StatusCode::OK && body.as_ref() == b"roundtrip");
        if sample > 0 {
            latency.push(elapsed);
        }
    }
    latency.sort_by(f64::total_cmp);
    let requests_per_second = 1000.0 * latency.len() as f64 / latency.iter().sum::<f64>();
    println!(
        "PASS {label} warm RTT n=30 ms median={:.3} p95={:.3}, sequential requests/s={:.1}",
        (latency[14] + latency[15]) / 2.0,
        latency[28],
        requests_per_second
    );
    let mut download = Vec::new();
    let mut upload = Vec::new();
    for sample in 0..=5 {
        let start = Instant::now();
        let (status, data) = sender
            .exchange(Method::GET, "/bulk", sample, Bytes::new())
            .await?;
        let received_rate = 4.0 / start.elapsed().as_secs_f64();
        ensure!(
            status == StatusCode::OK && data.len() == BULK_BYTES && data.iter().all(|&b| b == 0)
        );
        // Change the payload each round. Read back the stored bytes outside the timed interval.
        let payload = Bytes::from(vec![sample as u8 + 1; BULK_BYTES]);
        let start = Instant::now();
        let (status, _) = sender
            .exchange(Method::PUT, "/upload", sample, payload.clone())
            .await?;
        let sent_rate = 4.0 / start.elapsed().as_secs_f64();
        ensure!(status == StatusCode::CREATED || status == StatusCode::NO_CONTENT);
        let (status, stored) = sender
            .exchange(Method::GET, "/upload", sample, Bytes::new())
            .await?;
        ensure!(status == StatusCode::OK && stored == payload);
        if sample > 0 {
            download.push(received_rate);
            upload.push(sent_rate);
        }
    }
    for (direction, mut rates) in [("download", download), ("upload", upload)] {
        rates.sort_by(f64::total_cmp);
        println!(
            "PASS {label} {direction} 4 MiB x 5, MiB/s min={:.2} median={:.2} max={:.2}",
            rates[0], rates[2], rates[4]
        );
    }
    Ok(())
}

async fn stream(session: &Session, port: u32) -> Result<russh::ChannelStream<russh::client::Msg>> {
    Ok(session
        .channel_open_direct_tcpip("127.0.0.1", port, "127.0.0.1", 0)
        .await?
        .into_stream())
}

async fn measure_h2(
    stream: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    label: &str,
    origin: &'static str,
) -> Result<()> {
    let (sender, connection) = http2::handshake(TokioExecutor::new(), TokioIo::new(stream)).await?;
    tokio::try_join!(samples(Sender::Http2(sender, origin), label), async {
        Ok(connection.await?)
    })?;
    Ok(())
}

pub async fn measure(pin: Vec<u8>) -> Result<()> {
    // Match the product's SSH window, maximum packet and channel buffering (ssh/route.rs).
    let config = russh::client::Config {
        channel_buffer_size: 8,
        window_size: 256 * 1024,
        maximum_packet_size: 32768,
        ..Default::default()
    };
    let (mut session, _forwarded) = connect_with_config(pin, config).await?;
    ensure!(
        session
            .authenticate_password("probe", value("PASSWORD")?)
            .await?
            .success()
    );
    println!("RUN HTTP/1.1 over direct-tcpip");
    let (sender, connection) =
        http1::handshake(TokioIo::new(stream(&session, 9080).await?)).await?;
    tokio::try_join!(samples(Sender::Http1(sender), "HTTP/1.1"), async {
        Ok(connection.await?)
    })?;
    println!("RUN h2c over direct-tcpip");
    measure_h2(
        stream(&session, 9080).await?,
        "h2c",
        "http://127.0.0.1:9080",
    )
    .await?;

    println!("RUN TLS ALPN over direct-tcpip");
    let mut roots = RootCertStore::empty();
    roots.add(CertificateDer::from_pem_slice(
        value("HTTP_CERT")?.as_bytes(),
    )?)?;
    let mut tls = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    tls.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    let tls = TlsConnector::from(Arc::new(tls))
        .connect(
            ServerName::try_from("localhost")?,
            stream(&session, 9081).await?,
        )
        .await?;
    ensure!(
        tls.get_ref().1.alpn_protocol() == Some(b"h2"),
        "h2 ALPN failed"
    );
    measure_h2(tls, "TLS/ALPN h2", "https://localhost:9081").await?;
    disconnect(&session).await
}
