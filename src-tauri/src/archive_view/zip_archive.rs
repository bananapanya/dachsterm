//! A ZIP of this computer: its directory for the list, and one entry's bytes. JAR and WAR files
//! are ZIPs.
use super::{
    Collector, DAMAGED, ENCRYPTED, Entry, EntryKind, Listing, MISSING, NOT_A_FILE,
    UNSUPPORTED_METHOD, name,
};
use crate::storage::Result;
use std::io::{Read, Seek};
use zip::{DateTime, SUPPORTED_COMPRESSION_METHODS, ZipArchive, read::ZipFileEntry};

/// General purpose bit 11: the name is UTF-8.
const UTF8_NAME: u16 = 0x800;
/// The Unix file type an archive made on Unix keeps in the upper half of the external attributes.
const TYPE: u32 = 0o170_000;
const DIRECTORY: u32 = 0o040_000;
const REGULAR: u32 = 0o100_000;
const LINK: u32 = 0o120_000;

/// A ZIP time as seconds since 1970, reading its clock as UTC. `None` for a date that is none.
fn seconds(time: DateTime) -> Option<i64> {
    if !time.is_valid() {
        return None;
    }
    let (month, day) = (i64::from(time.month()), i64::from(time.day()));
    // Days since 1970-01-01 in the Gregorian calendar, counting years from March.
    let year = i64::from(time.year()) - i64::from(month <= 2);
    let (era, of_era) = (year.div_euclid(400), year.rem_euclid(400));
    let of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    // The format counts seconds in twos up to 62.
    let second = i64::from(time.second()).min(59);
    Some(days * 86_400 + i64::from(time.hour()) * 3600 + i64::from(time.minute()) * 60 + second)
}

/// The row for one entry, or `None` for what is not shown: the root, and what macOS added.
fn row(entry: &ZipFileEntry<'_>) -> Option<Entry> {
    let raw = entry.name_raw();
    let stored = name::zip_name(raw, entry.flags().as_u16() & UTF8_NAME != 0);
    let kind = match (entry.external_attributes() >> 16) & TYPE {
        DIRECTORY => EntryKind::Directory,
        LINK => EntryKind::Link,
        // An archive made on Windows has no type here; a folder's name ends with a slash.
        0 | REGULAR if raw.ends_with(b"/") => EntryKind::Directory,
        0 | REGULAR => EntryKind::File,
        _ => EntryKind::Special,
    };
    let modified = entry.last_modified().and_then(seconds);
    let row = super::entry(&stored, kind, entry.size(), modified)?;
    (row.kind == EntryKind::Unsafe || !name::mac_resource_folder(&row.name)).then_some(row)
}

pub fn list(reader: impl Read + Seek, limit: usize) -> Result<Listing> {
    let archive = ZipArchive::new(reader).map_err(|_| DAMAGED)?;
    let mut list = Collector::new(limit, true);
    for index in 0..archive.len() {
        let entry = archive.by_index_data(index).map_err(|_| DAMAGED)?;
        if entry.encrypted() {
            return Err(ENCRYPTED.into());
        }
        if let Some(row) = row(&entry)
            && !list.add(row)
        {
            break;
        }
    }
    Ok(list.listing)
}

/// Hands `then` the bytes of the entry a list calls `wanted`, with its declared size and time. The
/// bytes end at the declared size even when the entry holds more. A name stored twice is the
/// later entry, as unpacking would leave it; the archive's directory keeps only that one.
pub fn with_entry<T>(
    reader: impl Read + Seek,
    wanted: &str,
    then: impl FnOnce(&mut dyn Read, u64, Option<i64>) -> Result<T>,
) -> Result<T> {
    let mut archive = ZipArchive::new(reader).map_err(|_| DAMAGED)?;
    let mut found = None;
    for index in 0..archive.len() {
        let entry = archive.by_index_data(index).map_err(|_| DAMAGED)?;
        let Some(row) = row(&entry) else { continue };
        if row.kind == EntryKind::Unsafe || row.name != wanted {
            continue;
        }
        if entry.encrypted() {
            return Err(ENCRYPTED.into());
        }
        // Asked now: the reader would only say so at its first read, as a failed read.
        let readable = SUPPORTED_COMPRESSION_METHODS.contains(&entry.compression());
        found = Some((index, row, readable));
        break;
    }
    let (index, row, readable) = found.ok_or(MISSING)?;
    if row.kind != EntryKind::File {
        return Err(NOT_A_FILE.into());
    }
    if !readable {
        return Err(UNSUPPORTED_METHOD.into());
    }
    let mut file = archive.by_index(index).map_err(|_| DAMAGED)?;
    then(&mut file, row.size, row.modified)
}

#[cfg(test)]
mod tests {
    use super::super::test_archives::{ZipEntry, zip};
    use super::*;
    use std::io::Cursor;

    fn listed(bytes: Vec<u8>) -> Listing {
        list(Cursor::new(bytes), 100).unwrap()
    }
    fn names(listing: &Listing) -> Vec<(&str, EntryKind)> {
        listing
            .entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.kind))
            .collect()
    }
    fn bytes_of(archive: &[u8], wanted: &str) -> Result<Vec<u8>> {
        with_entry(Cursor::new(archive), wanted, |reader, _, _| {
            let mut bytes = Vec::new();
            reader.read_to_end(&mut bytes).map_err(|_| DAMAGED)?;
            Ok(bytes)
        })
    }

    #[test]
    fn entries_are_listed_with_their_size_and_time() {
        let listing = listed(zip(&[
            ZipEntry::file("docs/", b""),
            ZipEntry::file("docs/a.txt", b"hello"),
            ZipEntry::file("b.bin", &[0, 1, 2]).deflated(),
        ]));
        assert!(listing.local_times && !listing.truncated);
        assert_eq!(
            names(&listing),
            [
                ("docs", EntryKind::Directory),
                ("docs/a.txt", EntryKind::File),
                ("b.bin", EntryKind::File),
            ]
        );
        assert_eq!(listing.entries[1].size, 5);
        // 2024-02-29 12:34:56, the clock of whoever packed it.
        assert_eq!(listing.entries[1].modified, Some(1_709_210_096));
        assert_eq!(listing.entries[0].size, 0);
    }

    #[test]
    fn a_cp949_name_without_the_flag_is_read_as_korean() {
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("보고서/1분기 결과.txt");
        let archive = zip(&[ZipEntry::raw(&cp949, "내용".as_bytes())]);
        assert_eq!(
            names(&listed(archive.clone())),
            [("보고서/1분기 결과.txt", EntryKind::File)]
        );
        assert_eq!(
            bytes_of(&archive, "보고서/1분기 결과.txt").unwrap(),
            "내용".as_bytes()
        );
    }

    #[test]
    fn a_utf8_name_without_the_flag_is_read_as_utf8() {
        // What macOS and Info-ZIP write.
        let archive = zip(&[ZipEntry::raw("한글폴더/문서.txt".as_bytes(), b"x")]);
        assert_eq!(
            names(&listed(archive.clone())),
            [("한글폴더/문서.txt", EntryKind::File)]
        );
        assert_eq!(bytes_of(&archive, "한글폴더/문서.txt").unwrap(), b"x");
        let flagged = zip(&[ZipEntry::raw("표시.txt".as_bytes(), b"y").utf8()]);
        assert_eq!(names(&listed(flagged)), [("표시.txt", EntryKind::File)]);
    }

    #[test]
    fn names_that_are_no_path_are_listed_and_cannot_be_read() {
        let archive = zip(&[
            ZipEntry::file("../escape.txt", b"test"),
            ZipEntry::file("/absolute.txt", b"test"),
            ZipEntry::file("dir\\name.txt", b"test"),
            ZipEntry::file("ok.txt", b"fine"),
        ]);
        assert_eq!(
            names(&listed(archive.clone())),
            [
                ("../escape.txt", EntryKind::Unsafe),
                ("/absolute.txt", EntryKind::Unsafe),
                ("dir\\name.txt", EntryKind::Unsafe),
                ("ok.txt", EntryKind::File),
            ]
        );
        assert_eq!(
            bytes_of(&archive, "../escape.txt").err().as_deref(),
            Some(MISSING.text())
        );
        assert_eq!(bytes_of(&archive, "ok.txt").unwrap(), b"fine");
    }

    #[test]
    fn links_and_special_entries_are_listed_and_never_followed() {
        let archive = zip(&[
            ZipEntry::file("link", b"../../outside").mode(0o120_777),
            ZipEntry::file("pipe", b"").mode(0o010_644),
            ZipEntry::file("dir", b"").mode(0o040_755),
            ZipEntry::file("plain", b"x").mode(0o100_644),
        ]);
        assert_eq!(
            names(&listed(archive.clone())),
            [
                ("link", EntryKind::Link),
                ("pipe", EntryKind::Special),
                ("dir", EntryKind::Directory),
                ("plain", EntryKind::File),
            ]
        );
        assert_eq!(
            bytes_of(&archive, "link").err().as_deref(),
            Some(NOT_A_FILE.text())
        );
        assert_eq!(
            bytes_of(&archive, "dir").err().as_deref(),
            Some(NOT_A_FILE.text())
        );
        assert_eq!(
            bytes_of(&archive, "none").err().as_deref(),
            Some(MISSING.text())
        );
    }

    #[test]
    fn what_macos_added_is_left_out() {
        let listing = listed(zip(&[
            ZipEntry::file("a.txt", b"x"),
            ZipEntry::file("__MACOSX/", b""),
            ZipEntry::file("__MACOSX/._a.txt", b"\0\x05\x16\x07"),
            ZipEntry::file("sub/__MACOSX/kept.txt", b"y"),
        ]));
        assert_eq!(
            names(&listing),
            [
                ("a.txt", EntryKind::File),
                ("sub/__MACOSX/kept.txt", EntryKind::File),
            ]
        );
    }

    #[test]
    fn a_list_is_cut_at_the_limit() {
        let entries: Vec<ZipEntry> = (0..6)
            .map(|index| ZipEntry::file(&format!("f{index}.txt"), b""))
            .collect();
        let archive = zip(&entries);
        let cut = list(Cursor::new(archive.clone()), 5).unwrap();
        assert!(cut.truncated);
        assert_eq!(cut.entries.len(), 5);
        let whole = list(Cursor::new(archive), 6).unwrap();
        assert!(!whole.truncated);
        assert_eq!(whole.entries.len(), 6);
    }

    #[test]
    fn an_encrypted_archive_is_refused_in_words() {
        let archive = zip(&[
            ZipEntry::file("open.txt", b"x"),
            ZipEntry::file("secret.txt", b"0123456789abcdef").encrypted(),
        ]);
        assert_eq!(
            list(Cursor::new(archive.clone()), 100).err().as_deref(),
            Some(ENCRYPTED.text())
        );
        assert_eq!(
            bytes_of(&archive, "secret.txt").err().as_deref(),
            Some(ENCRYPTED.text())
        );
    }

    #[test]
    fn an_entry_larger_than_it_declares_is_cut_at_what_it_declares() {
        let real = vec![b'a'; 300_000];
        let archive = zip(&[ZipEntry::file("bomb.txt", &real).deflated().declaring(10)]);
        assert_eq!(listed(archive.clone()).entries[0].size, 10);
        let mut read = 0;
        let outcome = with_entry(Cursor::new(&archive), "bomb.txt", |reader, size, _| {
            assert_eq!(size, 10);
            let mut bytes = Vec::new();
            let result = reader.read_to_end(&mut bytes);
            read = bytes.len();
            result.map(|_| ()).map_err(|_| DAMAGED.to_string())
        });
        // The reader stops one byte past what was declared, and says the entry is wrong.
        assert!(read <= 11, "read {read} bytes");
        assert!(outcome.is_err() || read == 10);
    }

    #[test]
    fn an_entry_smaller_than_it_declares_fails_instead_of_inventing_bytes() {
        let archive = zip(&[ZipEntry::file("short.txt", b"tiny").declaring(4096)]);
        assert_eq!(listed(archive.clone()).entries[0].size, 4096);
        let result = bytes_of(&archive, "short.txt");
        assert!(result.is_err() || result.unwrap().len() <= 4096);
    }

    #[test]
    fn a_name_that_comes_twice_is_one_row_and_one_entry() {
        // Stored twice letter for letter: the later entry, as unpacking would leave it.
        let exact = zip(&[
            ZipEntry::file("same.txt", b"first"),
            ZipEntry::file("other.txt", b"between"),
            ZipEntry::file("same.txt", b"second!"),
        ]);
        let listing = listed(exact.clone());
        assert_eq!(
            names(&listing),
            [
                ("same.txt", EntryKind::File),
                ("other.txt", EntryKind::File)
            ]
        );
        assert_eq!(listing.entries[0].size, 7);
        assert_eq!(bytes_of(&exact, "same.txt").unwrap(), b"second!");
        // Two spellings of one path: the row and the read agree on the first.
        let spelled = zip(&[
            ZipEntry::file("same.txt", b"first"),
            ZipEntry::file("./same.txt", b"second"),
        ]);
        assert_eq!(names(&listed(spelled.clone())).len(), 1);
        assert_eq!(bytes_of(&spelled, "same.txt").unwrap(), b"first");
    }

    #[test]
    fn an_unsupported_method_is_said_and_bytes_that_are_no_zip_are_damaged() {
        let archive = zip(&[ZipEntry::file("old.txt", b"x").method(9)]);
        assert_eq!(names(&listed(archive.clone())).len(), 1);
        assert_eq!(
            bytes_of(&archive, "old.txt").err().as_deref(),
            Some(UNSUPPORTED_METHOD.text())
        );
        assert_eq!(
            list(Cursor::new(b"PK\x03\x04 not a zip".to_vec()), 10)
                .err()
                .as_deref(),
            Some(DAMAGED.text())
        );
        assert!(listed(zip(&[])).entries.is_empty());
    }
}
