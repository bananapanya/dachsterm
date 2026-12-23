use super::{
    INVALID,
    body::attachment,
    model::{HttpVersion, Settings},
};
use crate::{net_tools::dial::ByteStream, storage::Result, ui_text::MessageKey as Msg};
use std::{path::Path, sync::Arc};
use suppaftp::tokio_rustls::{
    TlsConnector,
    rustls::{
        ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
        client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        crypto::{self, CryptoProvider, ring},
        pki_types::{CertificateDer, ServerName, UnixTime, pem::PemObject},
    },
};
use tokio::{io::AsyncReadExt, sync::OnceCell};

const TLS: Msg = Msg::NATIVE_API_HTTP_TLS;

/// Name the certificate check that failed. What to do next differs: a CA file for an unknown
/// issuer, the right host name for a mismatch, nothing on this side for an expired one.
fn handshake_failure(error: &std::io::Error) -> Msg {
    use suppaftp::tokio_rustls::rustls::{CertificateError as Cert, Error};
    let reason = error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<Error>());
    match reason {
        Some(Error::InvalidCertificate(Cert::Expired | Cert::ExpiredContext { .. })) => {
            Msg::NATIVE_API_HTTP_TLS_EXPIRED
        }
        Some(Error::InvalidCertificate(Cert::NotValidYet | Cert::NotValidYetContext { .. })) => {
            Msg::NATIVE_API_HTTP_TLS_NOT_YET
        }
        Some(Error::InvalidCertificate(Cert::UnknownIssuer)) => Msg::NATIVE_API_HTTP_TLS_ISSUER,
        Some(Error::InvalidCertificate(
            Cert::NotValidForName | Cert::NotValidForNameContext { .. },
        )) => Msg::NATIVE_API_HTTP_TLS_NAME,
        _ => TLS,
    }
}
type Verdict<T> = std::result::Result<T, suppaftp::tokio_rustls::rustls::Error>;

/// Only used when verification is explicitly disabled. The handshake still checks the signature.
#[derive(Debug)]
struct UnverifiedChain(Arc<CryptoProvider>);
impl ServerCertVerifier for UnverifiedChain {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Verdict<ServerCertVerified> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Verdict<HandshakeSignatureValid> {
        crypto::verify_tls12_signature(
            message,
            cert,
            sig,
            &self.0.signature_verification_algorithms,
        )
    }
    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Verdict<HandshakeSignatureValid> {
        crypto::verify_tls13_signature(
            message,
            cert,
            sig,
            &self.0.signature_verification_algorithms,
        )
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}
pub(in crate::api) struct TlsDetails {
    pub stream: Box<dyn ByteStream>,
    pub version: Option<String>,
    pub http2: bool,
    pub certificate: Option<String>,
}

pub(in crate::api) async fn connect(
    stream: Box<dyn ByteStream>,
    host: &str,
    root: &Path,
    settings: &Settings,
    system_roots: &OnceCell<RootCertStore>,
    http_alpn: bool,
) -> Result<TlsDetails> {
    let provider = Arc::new(ring::default_provider());
    let builder = ClientConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .map_err(|_| TLS)?;
    let ca = &settings.ca_file;
    let builder = if settings.verify_tls.unwrap_or(true) {
        let mut roots = system_roots
            .get_or_try_init(|| async {
                let native = tokio::task::spawn_blocking(rustls_native_certs::load_native_certs)
                    .await
                    .map_err(|_| TLS)?;
                let mut roots = RootCertStore::empty();
                roots.add_parsable_certificates(native.certs);
                Ok::<_, Msg>(roots)
            })
            .await?
            .clone();
        if !ca.is_empty() {
            let mut bytes = Vec::new();
            attachment(root, ca)
                .await?
                .take(1024 * 1024 + 1)
                .read_to_end(&mut bytes)
                .await
                .map_err(|_| INVALID)?;
            if bytes.len() > 1024 * 1024 {
                return Err(INVALID.into());
            }
            let mut found = false;
            for cert in CertificateDer::pem_slice_iter(&bytes) {
                roots.add(cert.map_err(|_| TLS)?).map_err(|_| TLS)?;
                found = true;
            }
            if !found {
                return Err(TLS.into());
            }
        }
        builder.with_root_certificates(roots)
    } else {
        builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(UnverifiedChain(provider)))
    };
    let mut config =
        if let Some(binding) = super::identity::matching(&settings.client_certificates, host) {
            let binding = binding.clone();
            let (certs, key) = tokio::task::spawn_blocking(move || super::identity::load(binding))
                .await
                .map_err(|_| TLS)??;
            builder
                .with_client_auth_cert(certs, key)
                .map_err(|_| Msg::NATIVE_API_CLIENT_CERTIFICATE)?
        } else {
            builder.with_no_client_auth()
        };
    if http_alpn {
        config.alpn_protocols = match settings.http_version {
            HttpVersion::Auto => vec![b"h2".to_vec(), b"http/1.1".to_vec()],
            HttpVersion::Http1 => vec![b"http/1.1".to_vec()],
        };
    }
    let name = ServerName::try_from(host.to_owned()).map_err(|_| INVALID)?;
    let stream = TlsConnector::from(Arc::new(config))
        .connect(name, stream)
        .await
        .map_err(|error| handshake_failure(&error))?;
    let session = stream.get_ref().1;
    use suppaftp::tokio_rustls::rustls::ProtocolVersion;
    let version = session.protocol_version().map(|v| match v {
        ProtocolVersion::TLSv1_2 => "TLS 1.2".to_owned(),
        ProtocolVersion::TLSv1_3 => "TLS 1.3".to_owned(),
        version => format!("{version:?}"),
    });
    let http2 = session.alpn_protocol() == Some(b"h2");
    let certificate = session
        .peer_certificates()
        .and_then(|c| c.first())
        .and_then(|c| crate::net_tools::certificate_info(c.as_ref()))
        .map(|c| {
            format!(
                "{} · {}\n{} – {}\n{}",
                c.subject.unwrap_or_default(),
                c.issuer.unwrap_or_default(),
                c.not_before,
                c.not_after,
                c.names.join(", ")
            )
        });
    Ok(TlsDetails {
        stream: Box::new(stream),
        version,
        http2,
        certificate,
    })
}
