use crate::{storage::Result, ui_text::MessageKey as Msg};
use p12_keystore::{KeyStore, KeyStoreEntry, Pkcs12ImportPolicy};
use serde::{Deserialize, Serialize};
use std::{fs::File, io::Read, path::Path};
use suppaftp::tokio_rustls::rustls::pki_types::{
    CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, pem::PemObject,
};
use zeroize::Zeroizing;

const INVALID: Msg = Msg::NATIVE_API_CLIENT_CERTIFICATE;
type Identity = (Vec<CertificateDer<'static>>, PrivateKeyDer<'static>);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Binding {
    pub host: String,
    pub certificate: String,
    pub key: String,
    pub format: Format,
    pub password_variable: String,
    #[serde(skip)]
    pub password: Zeroizing<String>,
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Format {
    Pem,
    Pfx,
}

pub(crate) fn validate(bindings: &[Binding]) -> Result<()> {
    let mut names = std::collections::HashSet::new();
    if bindings.len() > 64 {
        return Err(INVALID.into());
    }
    for b in bindings {
        let pattern = b.host.strip_prefix("*.").unwrap_or(&b.host);
        if pattern.is_empty()
            || pattern.contains('*')
            || pattern.contains(['/', '@', '?', '#', '\\'])
            || pattern.chars().any(char::is_whitespace)
            || !names.insert(b.host.to_ascii_lowercase())
            || !Path::new(&b.certificate).is_absolute()
            || (matches!(b.format, Format::Pem) && !Path::new(&b.key).is_absolute())
        {
            return Err(INVALID.into());
        }
        if !b.password_variable.is_empty() {
            crate::api::env::valid_key(&b.password_variable)?;
        }
    }
    Ok(())
}
pub(in crate::api) fn matching<'a>(bindings: &'a [Binding], host: &str) -> Option<&'a Binding> {
    let host = host.trim_matches(['[', ']']);
    bindings
        .iter()
        .find(|b| b.host.trim_matches(['[', ']']).eq_ignore_ascii_case(host))
        .or_else(|| {
            let (_, parent) = host.split_once('.')?;
            bindings.iter().find(|b| {
                b.host
                    .strip_prefix("*.")
                    .is_some_and(|suffix| parent.eq_ignore_ascii_case(suffix))
            })
        })
}
fn bytes(path: &str) -> Result<Zeroizing<Vec<u8>>> {
    const MAX: u64 = 4 * 1024 * 1024;
    let file = File::open(path).map_err(|_| INVALID)?;
    if !file.metadata().map_err(|_| INVALID)?.is_file() {
        return Err(INVALID.into());
    }
    let mut bytes = Zeroizing::new(Vec::new());
    file.take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| INVALID)?;
    if bytes.len() as u64 > MAX {
        return Err(INVALID.into());
    }
    Ok(bytes)
}
pub(super) fn load(binding: Binding) -> Result<Identity> {
    if !binding.password_variable.is_empty() && binding.password.is_empty() {
        return Err(INVALID.into());
    }
    let cert = bytes(&binding.certificate)?;
    match binding.format {
        Format::Pem => {
            let certs = CertificateDer::pem_slice_iter(&cert)
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| INVALID)?;
            let key = bytes(&binding.key)?;
            let key = match PrivateKeyDer::from_pem_slice(&key) {
                Ok(key) => key,
                Err(_) => {
                    let pem = std::str::from_utf8(&key).map_err(|_| INVALID)?;
                    let (label, doc) = pkcs8::SecretDocument::from_pem(pem).map_err(|_| INVALID)?;
                    if label != "ENCRYPTED PRIVATE KEY" {
                        return Err(INVALID.into());
                    }
                    let doc = doc
                        .decode_msg::<pkcs8::EncryptedPrivateKeyInfoRef<'_>>()
                        .map_err(|_| INVALID)?
                        .decrypt(binding.password.as_bytes())
                        .map_err(|_| INVALID)?;
                    PrivatePkcs8KeyDer::from(doc.as_bytes().to_vec()).into()
                }
            };
            Ok((certs, key))
        }
        Format::Pfx => {
            let store = KeyStore::from_pkcs12(&cert, &binding.password, Pkcs12ImportPolicy::Strict)
                .map_err(|_| INVALID)?;
            let mut chains = store.entries().filter_map(|(_, e)| match e {
                KeyStoreEntry::PrivateKeyChain(c) => Some(c),
                _ => None,
            });
            let chain = chains.next().ok_or(INVALID)?;
            if chains.next().is_some() {
                return Err(INVALID.into());
            }
            Ok((
                chain
                    .certs()
                    .iter()
                    .map(|c| CertificateDer::from(c.as_der().to_vec()))
                    .collect(),
                PrivatePkcs8KeyDer::from(chain.key().as_der().to_vec()).into(),
            ))
        }
    }
}
