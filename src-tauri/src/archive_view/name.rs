//! Names inside an archive: which may be shown as a path, how a ZIP's name bytes become text, which
//! entries macOS added on its own, and what kind of archive a file is. Nothing here opens a file.

/// How much of a name a row shows for an entry that cannot be opened.
const SHOWN: usize = 300;
/// What an AppleDouble file begins with. macOS `tar` stores a file's extended attributes in one,
/// named `._<file>`, next to the file.
pub const APPLE_DOUBLE: [u8; 4] = [0x00, 0x05, 0x16, 0x07];

const CP437_HIGH: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u{a0}";

/// The entry's path with empty and `.` parts dropped, or `None` when it must not be used as a
/// path: absolute, climbing out with `..`, holding a colon or a backslash, or made of bytes that
/// were not text. The same rule as `safe_name` in `archive_helper.py`, which unpacks by it.
pub fn safe_name(name: &str) -> Option<String> {
    let refused = name.is_empty()
        || name.chars().count() > 4096
        || name.contains(['\\', '\0', '\u{fffd}'])
        || name.starts_with('/');
    if refused {
        return None;
    }
    let parts: Vec<&str> = name
        .split('/')
        .filter(|part| !part.is_empty() && *part != ".")
        .collect();
    if parts.iter().any(|part| *part == ".." || part.contains(':')) {
        return None;
    }
    Some(if parts.is_empty() {
        ".".into()
    } else {
        parts.join("/")
    })
}

/// A refused name as a row shows it: as written, but not without end.
pub fn shown(name: &str) -> String {
    name.chars().take(SHOWN).collect()
}

fn cp437(bytes: &[u8]) -> String {
    let high: Vec<char> = CP437_HIGH.chars().collect();
    bytes
        .iter()
        .map(|byte| match byte {
            0..0x80 => char::from(*byte),
            _ => high[usize::from(byte - 0x80)],
        })
        .collect()
}

/// A ZIP entry's name. The UTF-8 flag settles it when set. Without it the bytes decide: macOS and
/// Info-ZIP write UTF-8 names without the flag, Korean Windows writes CP949, and anything else is
/// the format's own CP437.
pub fn zip_name(raw: &[u8], utf8_flag: bool) -> String {
    if utf8_flag {
        return String::from_utf8_lossy(raw).into_owned();
    }
    if let Ok(text) = std::str::from_utf8(raw) {
        return text.into();
    }
    encoding_rs::EUC_KR
        .decode_without_bom_handling_and_without_replacement(raw)
        .map_or_else(|| cp437(raw), |text| text.into_owned())
}

/// What a ZIP made on macOS keeps resource forks in. Never something the user packed.
pub fn mac_resource_folder(name: &str) -> bool {
    name == "__MACOSX" || name.starts_with("__MACOSX/")
}

/// Whether the last part of the path is named like an AppleDouble file. The entry's first bytes
/// decide whether it is one.
pub fn apple_double_name(name: &str) -> bool {
    name.rsplit('/')
        .next()
        .is_some_and(|base| base.starts_with("._"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Container {
    Zip,
    Tar,
    TarGz,
}

/// A tar has no magic number at its start. Its first header's checksum is what every tar has.
fn tar_header(head: &[u8]) -> bool {
    let Some(header) = head.get(..512) else {
        return false;
    };
    let field = header[148..156]
        .iter()
        .filter(|byte| byte.is_ascii_digit())
        .try_fold(0u32, |sum, byte| {
            sum.checked_mul(8)?.checked_add(u32::from(byte - b'0'))
        });
    let sum: u32 = header
        .iter()
        .enumerate()
        .map(|(at, byte)| {
            if (148..156).contains(&at) {
                u32::from(b' ')
            } else {
                u32::from(*byte)
            }
        })
        .sum();
    header[148..156].iter().any(u8::is_ascii_digit) && field == Some(sum)
}

/// What the first bytes say the file is. `PK\x05\x06` is a ZIP with nothing in it.
pub fn container(head: &[u8]) -> Option<Container> {
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") {
        Some(Container::Zip)
    } else if head.starts_with(b"\x1f\x8b") {
        Some(Container::TarGz)
    } else if tar_header(head) {
        Some(Container::Tar)
    } else {
        None
    }
}

/// The archive a file tab looks inside, by its id for the window. The name must agree with the
/// bytes: office documents are ZIPs too and open as documents, and a `.gz` need not hold a tar.
pub fn format(name: &str, head: &[u8]) -> Option<&'static str> {
    let lower = name.to_lowercase();
    let ends = |endings: &[&str]| endings.iter().any(|ending| lower.ends_with(ending));
    match container(head)? {
        Container::Zip if ends(&[".zip", ".jar", ".war"]) => Some("zip"),
        Container::TarGz if ends(&[".tar.gz", ".tgz"]) => Some("tar.gz"),
        Container::Tar if ends(&[".tar"]) => Some("tar"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_that_leave_the_archive_are_refused() {
        for name in [
            "",
            "/etc/passwd",
            "../up.txt",
            "a/../../b",
            "a/..",
            "C:/Windows/x",
            "a\\b.txt",
            "a\0b",
            "깨짐\u{fffd}.txt",
            "stream.txt:hidden",
        ] {
            assert_eq!(safe_name(name), None, "{name:?}");
        }
        assert_eq!(safe_name(&"a".repeat(4097)), None);
        assert!(safe_name(&"a".repeat(4096)).is_some());
    }

    #[test]
    fn safe_names_lose_their_empty_and_dot_parts() {
        assert_eq!(safe_name("a/b.txt").as_deref(), Some("a/b.txt"));
        assert_eq!(safe_name("./a//b/./c/").as_deref(), Some("a/b/c"));
        assert_eq!(
            safe_name("보고서/1분기 결과.txt").as_deref(),
            Some("보고서/1분기 결과.txt")
        );
        assert_eq!(safe_name("./").as_deref(), Some("."));
        assert_eq!(safe_name("a/...").as_deref(), Some("a/..."));
    }

    #[test]
    fn a_refused_name_is_shown_cut_short() {
        assert_eq!(shown("../x"), "../x");
        assert_eq!(shown(&"가".repeat(400)).chars().count(), 300);
    }

    #[test]
    fn zip_names_without_the_flag_are_read_by_their_bytes() {
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("보고서/1분기 결과.txt");
        assert_eq!(zip_name(&cp949, false), "보고서/1분기 결과.txt");
        // macOS and Info-ZIP: UTF-8 bytes with no flag.
        assert_eq!(
            zip_name("한글폴더/문서.txt".as_bytes(), false),
            "한글폴더/문서.txt"
        );
        assert_eq!(zip_name(b"plain.txt", false), "plain.txt");
        // Neither UTF-8 nor CP949: 0xFF never begins a CP949 character.
        assert_eq!(zip_name(b"caf\x82\xff.txt", false), "café\u{a0}.txt");
    }

    #[test]
    fn the_flag_settles_a_zip_name() {
        assert_eq!(zip_name("한글.txt".as_bytes(), true), "한글.txt");
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("한글");
        // Flagged as UTF-8 but not UTF-8: shown as damaged, and so refused as a path.
        assert_eq!(safe_name(&zip_name(&cp949, true)), None);
    }

    #[test]
    fn what_macos_adds_is_told_by_name() {
        assert!(mac_resource_folder("__MACOSX"));
        assert!(mac_resource_folder("__MACOSX/a/._b.txt"));
        assert!(!mac_resource_folder("__MACOSX2/a"));
        assert!(!mac_resource_folder("a/__MACOSX/b"));
        assert!(apple_double_name("._a.txt"));
        assert!(apple_double_name("dir/._a.txt"));
        assert!(!apple_double_name("._dir/a.txt"));
        assert!(!apple_double_name("a._b"));
    }

    fn tar_head(name: &str) -> Vec<u8> {
        let mut header = tar::Header::new_ustar();
        header.set_path(name).unwrap();
        header.set_size(0);
        header.set_cksum();
        header.as_bytes().to_vec()
    }

    #[test]
    fn the_first_bytes_tell_the_container() {
        assert_eq!(container(b"PK\x03\x04rest"), Some(Container::Zip));
        assert_eq!(container(b"PK\x05\x06"), Some(Container::Zip));
        assert_eq!(container(b"\x1f\x8b\x08"), Some(Container::TarGz));
        assert_eq!(container(&tar_head("a.txt")), Some(Container::Tar));
        assert_eq!(container(&[0u8; 512]), None);
        assert_eq!(container(&[b' '; 512]), None);
        assert_eq!(container(b"plain words"), None);
        let mut damaged = tar_head("a.txt");
        damaged[0] ^= 1;
        assert_eq!(container(&damaged), None);
    }

    #[test]
    fn a_tab_looks_inside_only_when_the_name_agrees() {
        let zip = b"PK\x03\x04\x14\0";
        assert_eq!(format("a.zip", zip), Some("zip"));
        assert_eq!(format("App.JAR", zip), Some("zip"));
        assert_eq!(format("site.war", zip), Some("zip"));
        assert_eq!(format("a.docx", zip), None);
        assert_eq!(format("a.hwpx", zip), None);
        assert_eq!(format("a.tar.gz", b"\x1f\x8b\x08"), Some("tar.gz"));
        assert_eq!(format("a.TGZ", b"\x1f\x8b\x08"), Some("tar.gz"));
        assert_eq!(format("a.log.gz", b"\x1f\x8b\x08"), None);
        assert_eq!(format("a.tar", &tar_head("x")), Some("tar"));
        assert_eq!(format("a.tar", b"plain words"), None);
        assert_eq!(format("a.zip", b"plain words"), None);
    }
}
