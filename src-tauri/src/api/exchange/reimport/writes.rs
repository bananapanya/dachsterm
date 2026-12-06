use super::*;
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Read, Write};

// Remember bytes for rollback and reject edits after the preview. Metadata and sidecars have
// separate caps in the normal request path; the merge also caps its total in-memory changes.
struct Patch {
    relative: String,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
}
pub(super) struct Writes {
    folders: Vec<String>,
    files: Vec<Patch>,
    bytes: usize,
}
impl Writes {
    pub(super) fn new() -> Self {
        Self {
            folders: vec![],
            files: vec![],
            bytes: 0,
        }
    }
    pub(super) fn folder(&mut self, root: &Path, path: &str) -> Result<()> {
        if path.is_empty() || self.folders.iter().any(|p| p == path) {
            return Ok(());
        }
        let dir = root.join(path);
        match fs::symlink_metadata(&dir) {
            Ok(_) if files::resolve(root, path)?.is_dir() => return Ok(()),
            Ok(_) => return Err(files::INVALID_TARGET.into()),
            Err(e) if e.kind() == ErrorKind::NotFound => (),
            Err(e) => return Err(disk(e)),
        }
        let parent = path.rsplit_once('/').map_or("", |(p, _)| p);
        self.folder(root, parent)?;
        self.folders.push(path.into());
        Ok(())
    }
    pub(super) fn patch(
        &mut self,
        relative: &str,
        before: Option<Vec<u8>>,
        after: Vec<u8>,
    ) -> Result<()> {
        self.bytes = self
            .bytes
            .checked_add(before.as_ref().map_or(0, Vec::len) + after.len())
            .ok_or(LIMIT)?;
        if self.bytes > MAX_BYTES * 6 {
            return Err(LIMIT.into());
        }
        self.files.push(Patch {
            relative: relative.into(),
            before,
            after,
        });
        Ok(())
    }
    pub(super) fn unused(&self, root: &Path, path: &str) -> Result<bool> {
        if self
            .files
            .iter()
            .any(|p| p.relative.eq_ignore_ascii_case(path))
        {
            return Ok(false);
        }
        match fs::symlink_metadata(root.join(path)) {
            Ok(_) => Ok(false),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(true),
            Err(e) => Err(disk(e)),
        }
    }
    pub(super) fn revision(&self, scope: &str) -> String {
        let mut hash = Sha256::new();
        hash.update(scope.as_bytes());
        fn field(hash: &mut Sha256, data: &[u8]) {
            hash.update((data.len() as u64).to_le_bytes());
            hash.update(data);
        }
        for f in &self.folders {
            field(&mut hash, f.as_bytes());
        }
        for p in &self.files {
            field(&mut hash, p.relative.as_bytes());
            hash.update([p.before.is_some() as u8]);
            field(&mut hash, p.before.as_deref().unwrap_or_default());
            field(&mut hash, &p.after);
        }
        format!("{:x}", hash.finalize())
    }
    pub(super) fn commit(&self, root: &Path) -> Result<()> {
        let mut directories = vec![];
        let mut written = vec![];
        let apply = (|| {
            for folder in &self.folders {
                parent(root, folder)?;
                let path = root.join(folder);
                fs::create_dir(&path).map_err(disk)?;
                directories.push(path);
            }
            for patch in &self.files {
                parent(root, &patch.relative)?;
                let path = root.join(&patch.relative);
                if content(&path)? != patch.before {
                    return Err(CONFLICT.into());
                }
                if patch.before.is_some() {
                    crate::maintenance::atomic_write(&path, &patch.after)?;
                } else {
                    create(&path, &patch.after)?;
                }
                written.push(patch);
            }
            Ok(())
        })();
        if apply.is_err() {
            // Restore only our own writes. A concurrent external editor keeps its new revision.
            for patch in written.into_iter().rev() {
                if parent(root, &patch.relative).is_err() {
                    continue;
                }
                let path = root.join(&patch.relative);
                if content(&path).ok().flatten().as_deref() != Some(patch.after.as_slice()) {
                    continue;
                }
                if let Some(old) = &patch.before {
                    crate::maintenance::atomic_write(&path, old)?;
                } else {
                    fs::remove_file(path).map_err(disk)?;
                }
            }
            for dir in directories.into_iter().rev() {
                // Another writer may already have added an unrelated file to this folder.
                if let Err(e) = fs::remove_dir(dir)
                    && e.kind() != ErrorKind::DirectoryNotEmpty
                {
                    return Err(disk(e));
                }
            }
        }
        apply
    }
}
fn parent(root: &Path, relative: &str) -> Result<()> {
    let (dir, file) = relative.rsplit_once('/').unwrap_or(("", relative));
    files::validate_name(file)?;
    files::resolve(root, dir)?;
    Ok(())
}
pub(super) fn content(path: &Path) -> Result<Option<Vec<u8>>> {
    let m = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(disk(e)),
    };
    if files::is_link(&m) || !m.is_file() || m.len() > MAX_BYTES as u64 {
        return Err(files::INVALID_TARGET.into());
    }
    let mut data = vec![];
    fs::File::open(path)
        .map_err(disk)?
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut data)
        .map_err(disk)?;
    if data.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    Ok(Some(data))
}
fn create(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID)?).map_err(disk)?;
    file.write_all(bytes).map_err(disk)?;
    file.as_file().sync_all().map_err(disk)?;
    file.persist_noclobber(path).map_err(|e| disk(e.error))?;
    Ok(())
}
