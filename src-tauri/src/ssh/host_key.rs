//! First-connection host key trust, moved out of `ssh.rs` unchanged.
use super::{Event, Host};
use crate::hostkeys;
use crate::ui_text::{MessageKey, UiText};
use russh::keys::{HashAlg, PublicKeyOrCertificate};
use std::time::Duration;
use tokio::time::timeout;

impl Host {
    pub(super) async fn verify(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, UiText> {
        if key.certificate().is_some() {
            return Err(UiText::key(MessageKey::SSH_HOST_CERTIFICATE));
        }
        let key = &key.public_key();
        if hostkeys::check(&self.paths, &self.profile.host, self.profile.port, key)? {
            return Ok(true);
        }
        let _ = self.waiting.send(true);
        let challenge = uuid::Uuid::new_v4().to_string();
        *self.trust_request.lock().unwrap() = Some(challenge.clone());
        (self.sink)(Event::HostKey {
            challenge,
            host: self.profile.host.clone(),
            port: self.profile.port,
            algorithm: key.algorithm().to_string(),
            fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
        })?;
        tokio::select! {
            biased;
            _ = self.stop.changed() => return Err(UiText::key(MessageKey::SSH_TRUST_CANCELLED)),
            result = timeout(Duration::from_secs(120), self.trust.changed()) => {
                result.map_err(|_| UiText::key(MessageKey::SSH_TRUST_TIMEOUT))?.map_err(|_| UiText::key(MessageKey::SSH_TRUST_CANCELLED))?;
            }
        }
        self.trust_request.lock().unwrap().take();
        if *self.trust.borrow() != Some(true) {
            return Err(UiText::key(MessageKey::SSH_TRUST_DENIED));
        }
        let _ = self.waiting.send(false);
        let _guard = self.manager.host_lock.lock().unwrap();
        // Recheck under the writer lock: simultaneous first connections cannot overwrite trust.
        if !hostkeys::check(&self.paths, &self.profile.host, self.profile.port, key)? {
            hostkeys::remember(&self.paths[0], &self.profile.host, self.profile.port, key)?;
        }
        Ok(true)
    }
}
