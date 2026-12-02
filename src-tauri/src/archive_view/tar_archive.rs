//! A tar of this computer, plain or gzipped. A tar has no directory: listing it reads every
//! header, and reading an entry reads up to it. The caller opens the archive, since a plain tar
//! can skip over an entry's bytes and a gzipped one has to unpack them.
use super::{
    Collector, DAMAGED, Entry, EntryKind, Listing, MISSING, NOT_A_FILE, STOPPED, Stop, name,
};
use crate::storage::Result;
use std::io::{Cursor, Read};
use tar::EntryType;

/// How often a long listing says how far it is.
const PROGRESS_EVERY: usize = 500;

/// `None` for records that describe the next entry instead of being one.
fn kind(entry_type: EntryType, raw: &[u8]) -> Option<EntryKind> {
    Some(match entry_type {
        EntryType::Directory => EntryKind::Directory,
        // The oldest tars mark a folder only by the slash that ends its name.
        EntryType::Regular | EntryType::Continuous | EntryType::GNUSparse => {
            if raw.ends_with(b"/") {
                EntryKind::Directory
            } else {
                EntryKind::File
            }
        }
        EntryType::Symlink | EntryType::Link => EntryKind::Link,
        EntryType::XGlobalHeader
        | EntryType::XHeader
        | EntryType::GNULongName
        | EntryType::GNULongLink => return None,
        _ => EntryKind::Special,
    })
}

/// The row for one entry, before asking whether macOS added it.
fn row<R: Read>(entry: &tar::Entry<'_, R>) -> Option<Entry> {
    let raw = entry.path_bytes();
    let kind = kind(entry.header().entry_type(), &raw)?;
    let modified = entry
        .header()
        .mtime()
        .ok()
        .and_then(|at| at.try_into().ok());
    super::entry(&String::from_utf8_lossy(&raw), kind, entry.size(), modified)
}

/// An entry that may be an AppleDouble file by its name. Only its first bytes tell.
fn may_be_apple_double(row: &Entry) -> bool {
    row.kind == EntryKind::File && name::apple_double_name(&row.name)
}

/// The first bytes of an entry, taken off its front.
fn head(entry: &mut impl Read) -> std::io::Result<Vec<u8>> {
    let mut head = Vec::new();
    entry
        .take(name::APPLE_DOUBLE.len() as u64)
        .read_to_end(&mut head)?;
    Ok(head)
}

pub fn list<R: Read>(
    entries: tar::Entries<'_, R>,
    limit: usize,
    stop: &Stop,
    progress: &mut dyn FnMut(u32),
) -> Result<Listing> {
    // A stopped reader fails its next read, which is not a damaged file.
    let failed = || if stop.asked() { STOPPED } else { DAMAGED };
    let mut list = Collector::new(limit, false);
    for entry in entries {
        let mut entry = entry.map_err(|_| failed())?;
        if stop.asked() {
            return Err(STOPPED.into());
        }
        let Some(row) = row(&entry) else { continue };
        if may_be_apple_double(&row)
            && head(&mut entry).map_err(|_| failed())? == name::APPLE_DOUBLE
        {
            continue;
        }
        if !list.add(row) {
            break;
        }
        let count = list.listing.entries.len();
        if count.is_multiple_of(PROGRESS_EVERY) {
            progress(count as u32);
        }
    }
    Ok(list.listing)
}

/// Hands `then` the bytes of the first entry a list would call `wanted`, with its size and time.
pub fn with_entry<R: Read, T>(
    mut entries: tar::Entries<'_, R>,
    wanted: &str,
    then: impl FnOnce(&mut dyn Read, u64, Option<i64>) -> Result<T>,
) -> Result<T> {
    let (entry, head, row) = loop {
        let mut entry = entries.next().ok_or(MISSING)?.map_err(|_| DAMAGED)?;
        let Some(row) = row(&entry) else { continue };
        if row.kind == EntryKind::Unsafe || row.name != wanted {
            continue;
        }
        if row.kind != EntryKind::File {
            return Err(NOT_A_FILE.into());
        }
        let head = if may_be_apple_double(&row) {
            head(&mut entry).map_err(|_| DAMAGED)?
        } else {
            Vec::new()
        };
        // A list leaves an AppleDouble file out, so its name asks for a later entry or none.
        if head != name::APPLE_DOUBLE {
            break (entry, head, row);
        }
    };
    then(&mut Cursor::new(head).chain(entry), row.size, row.modified)
}

#[cfg(test)]
mod tests {
    use super::super::test_archives::{file, gz, tar, tar_header};
    use super::*;
    use flate2::read::MultiGzDecoder;

    fn list_of(
        reader: impl Read,
        limit: usize,
        stop: &Stop,
        progress: &mut dyn FnMut(u32),
    ) -> Result<Listing> {
        list(
            tar::Archive::new(reader).entries().unwrap(),
            limit,
            stop,
            progress,
        )
    }
    fn listed(bytes: &[u8]) -> Listing {
        list_of(bytes, 100, &Stop::never(), &mut |_| {}).unwrap()
    }
    fn names(listing: &Listing) -> Vec<(&str, EntryKind)> {
        listing
            .entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.kind))
            .collect()
    }
    fn bytes_of(archive: &[u8], wanted: &str) -> Result<Vec<u8>> {
        let mut archive = tar::Archive::new(archive);
        with_entry(archive.entries().unwrap(), wanted, |reader, _, _| {
            let mut bytes = Vec::new();
            reader.read_to_end(&mut bytes).map_err(|_| DAMAGED)?;
            Ok(bytes)
        })
    }
    fn sample() -> Vec<u8> {
        tar(|builder| {
            let folder = tar_header(b"docs/", EntryType::Directory, 0);
            builder.append(&folder, &[][..]).unwrap();
            file(builder, "docs/a.txt", b"hello");
            file(builder, "./한글 이름.txt", "내용".as_bytes());
        })
    }

    #[test]
    fn a_tar_is_listed_and_an_entry_is_read() {
        let archive = sample();
        let listing = listed(&archive);
        assert!(!listing.local_times && !listing.truncated);
        assert_eq!(
            names(&listing),
            [
                ("docs", EntryKind::Directory),
                ("docs/a.txt", EntryKind::File),
                ("한글 이름.txt", EntryKind::File),
            ]
        );
        assert_eq!(listing.entries[1].size, 5);
        assert_eq!(listing.entries[1].modified, Some(1_700_000_000));
        assert_eq!(bytes_of(&archive, "docs/a.txt").unwrap(), b"hello");
        assert_eq!(
            bytes_of(&archive, "한글 이름.txt").unwrap(),
            "내용".as_bytes()
        );
        assert_eq!(
            bytes_of(&archive, "docs").err().as_deref(),
            Some(NOT_A_FILE.text())
        );
        assert_eq!(
            bytes_of(&archive, "none").err().as_deref(),
            Some(MISSING.text())
        );
    }

    #[test]
    fn a_gzipped_tar_is_listed_and_an_entry_is_read() {
        let packed = gz(&sample());
        let unpacked = MultiGzDecoder::new(packed.as_slice());
        let listing = list_of(unpacked, 100, &Stop::never(), &mut |_| {}).unwrap();
        assert_eq!(listing.entries.len(), 3);
        let mut archive = tar::Archive::new(MultiGzDecoder::new(packed.as_slice()));
        let bytes = with_entry(
            archive.entries().unwrap(),
            "docs/a.txt",
            |reader, size, modified| {
                assert_eq!((size, modified), (5, Some(1_700_000_000)));
                let mut bytes = Vec::new();
                reader.read_to_end(&mut bytes).unwrap();
                Ok(bytes)
            },
        );
        assert_eq!(bytes.unwrap(), b"hello");
    }

    #[test]
    fn a_long_name_is_one_entry_under_its_whole_name() {
        let long = format!("{}/file.txt", "깊은폴더".repeat(40));
        let archive = tar(|builder| {
            let mut header = tar_header(b"x", EntryType::Regular, 2);
            builder.append_data(&mut header, &long, &b"ok"[..]).unwrap();
        });
        assert_eq!(names(&listed(&archive)), [(long.as_str(), EntryKind::File)]);
        assert_eq!(bytes_of(&archive, &long).unwrap(), b"ok");
    }

    #[test]
    fn links_and_special_entries_are_listed_and_never_followed() {
        let archive = tar(|builder| {
            let mut link = tar_header(b"link", EntryType::Symlink, 0);
            link.set_link_name("../../etc/passwd").unwrap();
            link.set_cksum();
            builder.append(&link, &[][..]).unwrap();
            let mut hard = tar_header(b"hard", EntryType::Link, 0);
            hard.set_link_name("real.txt").unwrap();
            hard.set_cksum();
            builder.append(&hard, &[][..]).unwrap();
            let pipe = tar_header(b"pipe", EntryType::Fifo, 0);
            builder.append(&pipe, &[][..]).unwrap();
            file(builder, "real.txt", b"x");
        });
        assert_eq!(
            names(&listed(&archive)),
            [
                ("link", EntryKind::Link),
                ("hard", EntryKind::Link),
                ("pipe", EntryKind::Special),
                ("real.txt", EntryKind::File),
            ]
        );
        assert_eq!(
            bytes_of(&archive, "link").err().as_deref(),
            Some(NOT_A_FILE.text())
        );
        assert_eq!(
            bytes_of(&archive, "hard").err().as_deref(),
            Some(NOT_A_FILE.text())
        );
    }

    #[test]
    fn names_that_are_no_path_are_listed_and_cannot_be_read() {
        let archive = tar(|builder| {
            for name in [&b"../escape.txt"[..], b"/abs.txt", b"bad\xff\xfename.txt"] {
                let header = tar_header(name, EntryType::Regular, 1);
                builder.append(&header, &b"x"[..]).unwrap();
            }
            file(builder, "ok.txt", b"fine");
        });
        assert_eq!(
            names(&listed(&archive)),
            [
                ("../escape.txt", EntryKind::Unsafe),
                ("/abs.txt", EntryKind::Unsafe),
                ("bad\u{fffd}\u{fffd}name.txt", EntryKind::Unsafe),
                ("ok.txt", EntryKind::File),
            ]
        );
        assert_eq!(bytes_of(&archive, "ok.txt").unwrap(), b"fine");
    }

    #[test]
    fn apple_double_entries_are_left_out_by_their_first_bytes() {
        let attributes = b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X";
        let archive = tar(|builder| {
            file(builder, "./._a.txt", attributes);
            file(builder, "./a.txt", b"real");
            file(builder, "dir/._b.txt", attributes);
            file(builder, "dir/b.txt", b"also real");
            // Named like one, but an ordinary file someone made.
            file(builder, "._notes", b"mine, not macOS's");
        });
        assert_eq!(
            names(&listed(&archive)),
            [
                ("a.txt", EntryKind::File),
                ("dir/b.txt", EntryKind::File),
                ("._notes", EntryKind::File),
            ]
        );
        assert_eq!(bytes_of(&archive, "a.txt").unwrap(), b"real");
        // The bytes looked at to tell are still the start of what is read.
        assert_eq!(bytes_of(&archive, "._notes").unwrap(), b"mine, not macOS's");
        assert_eq!(
            bytes_of(&archive, "._a.txt").err().as_deref(),
            Some(MISSING.text())
        );
    }

    #[test]
    fn a_list_is_cut_at_the_limit_and_reports_how_far_it_is() {
        let archive = tar(|builder| {
            for index in 0..1100 {
                file(builder, &format!("f{index}"), b"");
            }
        });
        let mut reports = Vec::new();
        let whole = list_of(archive.as_slice(), 2000, &Stop::never(), &mut |count| {
            reports.push(count)
        })
        .unwrap();
        assert_eq!((whole.entries.len(), whole.truncated), (1100, false));
        assert_eq!(reports, [500, 1000]);
        let cut = list_of(archive.as_slice(), 1000, &Stop::never(), &mut |_| {}).unwrap();
        assert_eq!((cut.entries.len(), cut.truncated), (1000, true));
    }

    #[test]
    fn a_name_that_comes_twice_reads_its_first_entry() {
        let archive = tar(|builder| {
            file(builder, "same.txt", b"first");
            file(builder, "./same.txt", b"second");
        });
        assert_eq!(listed(&archive).entries.len(), 1);
        assert_eq!(bytes_of(&archive, "same.txt").unwrap(), b"first");
    }

    #[test]
    fn a_stopped_listing_says_it_was_stopped_and_a_cut_file_is_damaged() {
        let (sender, receiver) = tokio::sync::watch::channel(true);
        let stopped = list_of(sample().as_slice(), 100, &Stop(receiver), &mut |_| {});
        assert_eq!(stopped.err().as_deref(), Some(STOPPED.text()));
        drop(sender);
        let whole = gz(&sample());
        let cut = &whole[..whole.len() / 2];
        let damaged = list_of(MultiGzDecoder::new(cut), 100, &Stop::never(), &mut |_| {});
        assert_eq!(damaged.err().as_deref(), Some(DAMAGED.text()));
        let not_tar = list_of(&b"not a tar at all"[..], 100, &Stop::never(), &mut |_| {});
        assert_eq!(not_tar.err().as_deref(), Some(DAMAGED.text()));
    }
}
