use crate::{credentials, failure::disk, storage::Result, ui_text::MessageKey as Msg};
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use cookie_store::{Cookie, CookieDomain, CookieStore};
use serde::Serialize;
use std::{
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio::sync::Semaphore;
use url::Url;
use zeroize::Zeroizing;

const CORRUPT: Msg = Msg::NATIVE_API_REQUEST_PRIVATE_DATA;
const MAX_COOKIES: usize = 3000;
const MAX_FILE: usize = 32 * 1024 * 1024;

#[derive(Serialize)]
pub struct CookieSummary {
    name: String,
    domain: String,
    path: String,
    secure: bool,
}

struct Jar {
    directory: PathBuf,
    credential: String,
    cache: Mutex<Option<CookieStore>>,
    access: Arc<Semaphore>,
}

#[derive(Clone)]
pub(crate) struct Cookies(Arc<Jar>);

impl Cookies {
    pub(crate) fn new(dir: PathBuf, id: String) -> Self {
        Self(Arc::new(Jar {
            directory: dir,
            credential: format!("api-cookies-{id}"),
            cache: Mutex::default(),
            access: Arc::new(Semaphore::new(1)),
        }))
    }

    // The permit travels with the blocking job. If its caller cancels, a later send still
    // waits for any in-progress write before loading or changing the same jar.
    async fn access<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Jar) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let jar = self.0.clone();
        let permit = jar
            .access
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| CORRUPT)?;
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            f(&jar)
        })
        .await
        .map_err(|_| Msg::NATIVE_BLOCKING_THE_WORK_STOPPED_BEFORE_IT.text())?
    }

    pub(crate) async fn header(&self, url: &Url) -> Result<Option<String>> {
        let url = url.clone();
        self.access(move |jar| {
            let store = jar.snapshot()?;
            let mut items = store.matches(&url);
            items.retain(|cookie| cookie.secure() != Some(true) || url.scheme() == "https");
            items.sort_by_key(|c| std::cmp::Reverse(c.path.len()));
            let pairs: Vec<_> = items
                .into_iter()
                .map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
                .collect();
            Ok((!pairs.is_empty()).then(|| pairs.join("; ")))
        })
        .await
    }

    pub(crate) async fn store(&self, url: &Url, values: Vec<String>) -> Result<()> {
        if values.is_empty() {
            return Ok(());
        }
        let url = url.clone();
        self.access(move |jar| {
            let mut store = jar.snapshot()?;
            for raw in values.into_iter().filter(|s| s.len() <= 4096) {
                let Ok(mut cookie) = Cookie::parse(raw, &url) else {
                    continue;
                };
                if cookie.secure() == Some(true) && url.scheme() != "https" {
                    continue;
                }
                if let CookieDomain::Suffix(domain) = &cookie.domain
                    && psl::suffix_str(domain).is_some_and(|s| s == domain)
                {
                    if !cookie.domain.host_is_identical(&url) {
                        continue;
                    }
                    cookie.domain = CookieDomain::host_only(&url).map_err(|_| CORRUPT)?;
                }
                let _ = store.insert(cookie.into_owned(), &url);
            }
            let current: CookieStore = CookieStore::from_cookies(
                store.iter_unexpired().cloned().map(Ok::<_, String>),
                false,
            )?;
            if current.iter_any().count() > MAX_COOKIES {
                return Err(Msg::NATIVE_API_REQUEST_COOKIE_LIMIT.into());
            }
            jar.persist(&current)?;
            *jar.cache.lock().unwrap() = Some(current);
            Ok(())
        })
        .await
    }

    pub(in crate::api) async fn list(&self) -> Result<Vec<CookieSummary>> {
        self.access(|jar| {
            let store = jar.snapshot()?;
            let mut entries: Vec<_> = store
                .iter_unexpired()
                .map(|c| CookieSummary {
                    name: c.name().into(),
                    domain: String::from(&c.domain),
                    path: String::from(&c.path),
                    secure: c.secure() == Some(true),
                })
                .collect();
            entries
                .sort_by(|a, b| (&a.domain, &a.path, &a.name).cmp(&(&b.domain, &b.path, &b.name)));
            Ok(entries)
        })
        .await
    }

    pub(in crate::api) async fn clear(&self) -> Result<()> {
        self.access(|jar| {
            remove_if_present(&jar.directory.join("cookies.enc"))?;
            *jar.cache.lock().unwrap() = Some(CookieStore::default());
            // An earlier clear may have removed the file before the OS store was available.
            // Always retry the credential deletion, including when the file is already gone.
            credentials::delete(&jar.credential)
        })
        .await
    }
}

impl Jar {
    fn snapshot(&self) -> Result<CookieStore> {
        if let Some(store) = self.cache.lock().unwrap().clone() {
            return Ok(store);
        }
        let loaded = match read_file(&self.directory.join("cookies.enc"))? {
            None => CookieStore::new(),
            Some(blob) => {
                let key = credentials::get(&self.credential)?;
                let key = key_from(&key)?;
                let plain = decrypt(&key, self.credential.as_bytes(), &blob)?;
                cookie_store::serde::json::load(plain.as_slice()).map_err(|_| CORRUPT)?
            }
        };
        *self.cache.lock().unwrap() = Some(loaded.clone());
        Ok(loaded)
    }

    fn persist(&self, store: &CookieStore) -> Result<()> {
        let file = self.directory.join("cookies.enc");
        if !store.iter_unexpired().any(|c| c.is_persistent()) {
            // Keep the per-collection encryption key available for future persistent cookies.
            // An explicit clear also removes this key.
            return remove_if_present(&file);
        }
        let key = if let Some(encoded) = credentials::get_optional(&self.credential)? {
            key_from(&encoded)?
        } else {
            if file.try_exists().map_err(disk)? {
                return Err(CORRUPT.into());
            }
            let key = Zeroizing::new(crate::vault::random::<32>()?);
            credentials::set(&self.credential, &Zeroizing::new(STANDARD.encode(&key[..])))?;
            key
        };
        let mut plain = Zeroizing::new(Vec::new());
        cookie_store::serde::json::save(store, &mut *plain).map_err(|_| CORRUPT)?;
        let blob = encrypt(&key, self.credential.as_bytes(), &plain)?;
        fs::create_dir_all(&self.directory).map_err(disk)?;
        crate::maintenance::atomic_write(&file, &blob)
    }
}

fn remove_if_present(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(disk(e)),
    }
}

fn read_file(path: &Path) -> Result<Option<Vec<u8>>> {
    let mut blob = Vec::new();
    match fs::File::open(path) {
        Ok(file) => file
            .take((MAX_FILE + 1) as u64)
            .read_to_end(&mut blob)
            .map_err(disk)?,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(disk(e)),
    };
    if blob.len() > MAX_FILE {
        return Err(CORRUPT.into());
    }
    Ok(Some(blob))
}

fn key_from(s: &str) -> Result<Zeroizing<[u8; 32]>> {
    let decoded = Zeroizing::new(STANDARD.decode(s).map_err(|_| CORRUPT)?);
    Ok(Zeroizing::new(
        decoded.as_slice().try_into().map_err(|_| CORRUPT)?,
    ))
}

fn encrypt(key: &[u8; 32], aad: &[u8], plain: &[u8]) -> Result<Vec<u8>> {
    let nonce = crate::vault::random::<12>()?;
    let mut blob = nonce.to_vec();
    blob.extend(
        Aes256Gcm::new(key.into())
            .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad })
            .map_err(|_| CORRUPT)?,
    );
    Ok(blob)
}

fn decrypt(key: &[u8; 32], aad: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    let (nonce, cipher) = blob.split_at_checked(12).ok_or(CORRUPT)?;
    Ok(Zeroizing::new(
        Aes256Gcm::new(key.into())
            .decrypt(Nonce::from_slice(nonce), Payload { msg: cipher, aad })
            .map_err(|_| CORRUPT)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "uses the host OS credential store"]
    async fn persistent_cookie_restart_uses_os_key_and_clear_can_retry() {
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = credentials::delete(&self.0);
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let guard = Cleanup(format!("api-cookies-{id}"));
        let path = dir.path().join("cookies.enc");
        let fresh = || Cookies::new(dir.path().to_owned(), id.clone());
        let url = Url::parse("https://example.org/account").unwrap();
        let jar = fresh();
        jar.store(
            &url,
            vec![
                "persistent=example-value; Max-Age=600; Secure".into(),
                "session=disappears".into(),
            ],
        )
        .await
        .unwrap();
        let disk = fs::read(&path).unwrap();
        assert!(
            !disk
                .windows(b"example-value".len())
                .any(|bytes| bytes == b"example-value")
        );
        assert!(credentials::get_optional(&guard.0).unwrap().is_some());
        drop(jar);
        let reopened = fresh();
        assert_eq!(
            reopened.header(&url).await.unwrap().as_deref(),
            Some("persistent=example-value")
        );
        // Reproduce an interrupted clear that removed its file before deleting its OS key.
        fs::remove_file(&path).unwrap();
        reopened.clear().await.unwrap();
        assert!(reopened.header(&url).await.unwrap().is_none());
        assert!(credentials::get_optional(&guard.0).unwrap().is_none());
        reopened.clear().await.unwrap();
    }

    #[test]
    fn jar_envelope_authenticates_both_bytes_and_collection() {
        let key = crate::vault::random().unwrap();
        let blob = encrypt(&key, b"one", b"value").unwrap();
        assert_eq!(decrypt(&key, b"one", &blob).unwrap().as_slice(), b"value");
        assert!(decrypt(&key, b"two", &blob).is_err());
    }

    #[tokio::test]
    async fn cookie_scope_uses_host_path_secure_and_public_suffix() {
        let tmp = tempfile::tempdir().unwrap();
        let jar = Cookies::new(tmp.path().to_owned(), "test".into());
        let host = Url::parse("https://app.example.co.uk/account").unwrap();
        jar.store(
            &host,
            vec![
                "user=session; Path=/account; Secure".into(),
                "bad=public; Domain=co.uk".into(),
                "shared=yes; Domain=example.co.uk; Path=/".into(),
            ],
        )
        .await
        .unwrap();
        assert_eq!(
            jar.header(&host).await.unwrap().as_deref(),
            Some("user=session; shared=yes")
        );
        for url in [
            "https://next.example.co.uk/account",
            "http://app.example.co.uk/account",
            "https://app.example.co.uk/accounts",
        ] {
            assert_eq!(
                jar.header(&Url::parse(url).unwrap())
                    .await
                    .unwrap()
                    .as_deref(),
                Some("shared=yes")
            );
        }
        let tls = Url::parse("https://localhost/").unwrap();
        jar.store(&tls, vec!["local=one; Secure".into()])
            .await
            .unwrap();
        assert!(
            jar.header(&Url::parse("http://localhost/").unwrap())
                .await
                .unwrap()
                .is_none()
        );
        jar.clear().await.unwrap();
        assert!(jar.header(&host).await.unwrap().is_none());
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 0);
    }
}
