//! IX.7: adds new keys to the fixture account's `authorized_keys` through the product engine with
//! the session's password, then logs in with each key alone. The keys are made here and thrown
//! away with the fixture; their Passphrase is random.
use super::{Result, begin};
use dachsterm::{
    key_install::{self, Outcome, Report, Request, Test},
    ssh::{Connections, Event, Sink},
    ssh_keygen,
    storage::{Profile, Store},
};
use std::{path::PathBuf, sync::Arc};
use zeroize::Zeroizing;

struct Fixture<'a> {
    manager: &'a Arc<Connections>,
    store: &'a Arc<Store>,
    paths: &'a [PathBuf],
    profile: &'a Profile,
    password: String,
}

impl Fixture<'_> {
    async fn install(&self, key_path: &str, passphrase: &str) -> Result<Report> {
        let id = uuid::Uuid::new_v4().to_string();
        let (manager, owner) = (self.manager.clone(), id.clone());
        let sink: Sink = Arc::new(move |event| {
            if let Event::HostKey { .. } = event
                && let Ok(control) = manager.control(&owner)
            {
                let _ = control.trust.send(Some(true));
            }
            Ok(())
        });
        let report = key_install::run(Request {
            connections: self.manager.clone(),
            id: id.clone(),
            profile: self.profile.clone(),
            secret: Some(Zeroizing::new(self.password.clone())),
            route: Default::default(),
            paths: self.paths.to_vec(),
            sink,
            store: self.store.clone(),
            key_path: key_path.into(),
            passphrase: Zeroizing::new(passphrase.into()),
        })
        .await?;
        assert!(
            self.manager.control(&id).is_err(),
            "a finished install left its connection registered"
        );
        Ok(report)
    }
}

pub async fn run(
    manager: &Arc<Connections>,
    store: &Arc<Store>,
    paths: &[PathBuf],
    profile: &Profile,
    password: String,
    folder: &str,
) -> Result<()> {
    let fixture = Fixture {
        manager,
        store,
        paths,
        profile,
        password,
    };
    let plain = ssh_keygen::generate("ix7_plain", "ix7@probe", "", folder)?;
    let report = fixture.install(&plain.path, "").await?;
    assert_eq!(report.outcome, Outcome::Added);
    assert!(report.warnings.is_empty(), "fixture home flagged as loose");
    assert!(matches!(report.test, Test::Passed), "{report:?}");
    let report = fixture.install(&plain.path, "").await?;
    assert_eq!(report.outcome, Outcome::Present);
    assert!(matches!(report.test, Test::Passed), "{report:?}");
    println!("PASS key install adds once, then finds it present; key alone logs in");

    let phrase = uuid::Uuid::new_v4().to_string();
    let locked = ssh_keygen::generate("ix7_locked", "ix7@probe", &phrase, folder)?;
    let report = fixture.install(&locked.path, "").await?;
    assert_eq!(report.outcome, Outcome::Added);
    assert!(matches!(report.test, Test::NoPassphrase), "{report:?}");
    let report = fixture.install(&locked.path, &phrase).await?;
    assert_eq!(report.outcome, Outcome::Present);
    assert!(matches!(report.test, Test::Passed), "{report:?}");
    let report = fixture.install(&locked.path, "wrong").await?;
    assert!(matches!(report.test, Test::Failed { .. }), "{report:?}");
    println!("PASS key install with a Passphrase: skipped without it, trial login with it");

    // What switching the session's login to the key makes of it: a terminal over the key alone.
    let mut keyed = profile.clone();
    keyed.id = String::new();
    keyed.auth = "key".into();
    keyed.key_path = plain.path.clone();
    let keyed = store.save(keyed, None)?;
    let mut terminal = begin(manager, store, paths, keyed, String::new())?;
    terminal.connected(false).await?;
    terminal.send("printf 'IX7_KEY_OK\\n'\r").await?;
    terminal.marker("IX7_KEY_OK").await?;
    terminal.stop().await?;
    println!("PASS terminal logs in with the installed key");
    Ok(())
}
