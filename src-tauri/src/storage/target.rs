//! What "the same target" means for a session, by what the comparison protects. A form, a secret
//! and a reused connection each care about a different part of the profile, so each has its own
//! test here instead of field lists repeated where they are used.
use super::Profile;

impl Profile {
    /// The same server, account and way of logging in, whatever the session is called.
    pub(crate) fn same_endpoint(&self, other: &Profile) -> bool {
        self.protocol == other.protocol
            && self.host == other.host
            && self.port == other.port
            && self.username == other.username
            && self.auth == other.auth
            && self.key_path == other.key_path
            && self.jump_ids == other.jump_ids
            && self.tls_ca_path == other.tls_ca_path
    }

    /// The same saved session still logging in to the same place, so a secret entered for one
    /// belongs to the other and a connection made for one may serve the other.
    pub(crate) fn same_login(&self, other: &Profile) -> bool {
        self.id == other.id && self.same_endpoint(other)
    }

    /// Nothing that decides where or how the session connects changed: what the form showed is
    /// still what would be used. Names, tags and other display fields are free to differ.
    pub(crate) fn same_connection(&self, other: &Profile) -> bool {
        self.same_endpoint(other)
            && self.encoding == other.encoding
            && self.cert_path == other.cert_path
            && self.agent_source == other.agent_source
            && match (&self.proxy, &other.proxy) {
                (None, None) => true,
                // The password reference the backend keeps is not part of the target.
                (Some(a), Some(b)) => a.same_target(b),
                _ => false,
            }
    }
}

#[cfg(test)]
mod tests {
    use super::super::Profile;
    use super::super::tests::profile;

    fn changed(edit: impl Fn(&mut Profile)) -> Profile {
        let mut p = profile();
        edit(&mut p);
        p
    }

    #[test]
    fn display_fields_never_change_the_target() {
        let base = profile();
        let renamed = changed(|p| {
            p.name = "다른 이름".into();
            p.tags = vec!["prod".into()];
            p.favorite = true;
        });
        assert!(base.same_login(&renamed) && base.same_connection(&renamed));
    }

    #[test]
    fn a_secret_follows_the_session_and_its_login() {
        let base = profile();
        assert!(!base.same_login(&changed(|p| p.id = "other".into())));
        assert!(!base.same_login(&changed(|p| p.host = "elsewhere".into())));
        assert!(!base.same_login(&changed(|p| p.auth = "key".into())));
        assert!(!base.same_login(&changed(|p| p.jump_ids = vec!["j".into()])));
        // How bytes are shown does not move where the password is used.
        assert!(base.same_login(&changed(|p| p.encoding = "euc-kr".into())));
    }

    #[test]
    fn the_form_target_covers_the_route_and_session_settings() {
        let base = profile();
        assert!(!base.same_connection(&changed(|p| p.port = 2222)));
        assert!(!base.same_connection(&changed(|p| p.encoding = "euc-kr".into())));
        assert!(!base.same_connection(&changed(|p| p.cert_path = "/k-cert.pub".into())));
        assert!(!base.same_connection(&changed(|p| p.agent_source = "pageant".into())));
        // The form's copy may come with another ID; the saved one is read by ID already.
        assert!(base.same_connection(&changed(|p| p.id = "other".into())));
    }
}
