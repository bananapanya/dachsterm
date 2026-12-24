//! Refuses remote paths that pass through a link, before each step that would follow one.
use super::{Backend, Metadata, remote_path};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use std::collections::HashMap;

/// Every folder on the way to `path`, from the top, and `path` itself.
fn places(path: &str) -> Vec<String> {
    let mut current = String::new();
    path.split('/')
        .filter(|part| !part.is_empty())
        .map(|part| {
            current.push('/');
            current.push_str(part);
            current.clone()
        })
        .collect()
}

/// Whether the walk down a path goes on. Nothing is below a place that does not exist.
fn goes_on(found: Result<Option<bool>>) -> Result<bool> {
    match found? {
        Some(true) => Err(Msg::NATIVE_TRANSFER_QUEUE_CANNOT_FOLLOW_REMOTE_LINK.into()),
        Some(false) => Ok(true),
        None => Ok(false),
    }
}

impl Backend<'_> {
    pub(super) async fn remote_guard(&self, path: &str, include_leaf: bool) -> Result<()> {
        remote_path(path)?;
        if include_leaf {
            return self.remote_guards(&[path]).await;
        }
        match path.trim_end_matches('/').rsplit_once('/') {
            Some((parent, _)) if !parent.is_empty() => self.remote_guards(&[parent]).await,
            _ => Ok(()),
        }
    }
    /// The paths of one file share most of their folders, so each place is asked about once. An
    /// SFTP session takes several requests at a time: asking for all of them together costs one
    /// round trip instead of one per folder, for every file of a transfer.
    pub(super) async fn remote_guards(&self, paths: &[&str]) -> Result<()> {
        let mut known: HashMap<String, Result<Option<bool>>> = HashMap::new();
        let link = |m: Option<Metadata>| m.map(|m| m.link);
        for path in paths {
            remote_path(path)?;
        }
        if self.sftp.is_some() {
            let mut asked: Vec<String> = paths.iter().flat_map(|p| places(p)).collect();
            asked.sort_unstable();
            asked.dedup();
            let found = futures_util::future::join_all(asked.iter().map(|p| self.remote_meta(p)));
            let found = found.await;
            known.extend(
                asked
                    .into_iter()
                    .zip(found.into_iter().map(|m| m.map(link))),
            );
        }
        for path in paths {
            for place in places(path) {
                let found = match known.get(&place) {
                    Some(found) => found.clone(),
                    None => {
                        let found = self.remote_meta(&place).await.map(link);
                        known.insert(place, found.clone());
                        found
                    }
                };
                if !goes_on(found)? {
                    break;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn places_run_from_the_top_to_the_path_itself() {
        assert_eq!(places("/a/한글/c"), ["/a", "/a/한글", "/a/한글/c"]);
        assert!(places("/").is_empty());
    }

    #[test]
    fn a_link_or_an_error_refuses_and_a_missing_place_ends_the_walk() {
        assert_eq!(goes_on(Ok(Some(false))), Ok(true));
        assert_eq!(goes_on(Ok(None)), Ok(false));
        assert!(goes_on(Ok(Some(true))).is_err());
        assert_eq!(goes_on(Err("denied".into())), Err("denied".into()));
    }
}
