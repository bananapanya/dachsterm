//! Looking inside archives on the server (FX.6) against the real OpenSSH fixture: the server's own
//! Python reads the archive, and only the list or one entry's bytes cross the connection.
use super::*;
use dachsterm::archive_view::{self, EntryKind, Stop};
use russh::ChannelMsg;
use std::io::Write;
use tokio::io::AsyncWriteExt;

/// A ZIP holding `../escape.txt`, as a tool that checks nothing would write it.
const ESCAPING_ZIP: &str = "UEsDBBQAAAAAAAAAIQAMfn/YBAAAAAQAAAANAAAALi4vZXNjYXBlLnR4dHRlc3RQSwECFAAUAAAAAAAAACEADH5/2AQAAAAEAAAADQAAAAAAAAAAAAAAgAEAAAAALi4vZXNjYXBlLnR4dFBLBQYAAAAAAQABADsAAAAvAAAAAAA=";
const KOREAN_NAME: &str = "보고서/1분기 결과.txt";
/// Part of the helper's command line, written so that the `pgrep` looking for it does not match
/// its own shell.
const HELPER_PROCESS: &str = "[s]ys.stdin.buffer.read";

/// Fixture setup and checks the app itself never runs, on a channel of their own.
async fn shell(manager: &Connections, id: &str, script: &str) -> Result<String> {
    let mut channel = manager.handle(id)?.channel_open_session().await?;
    channel.exec(true, script).await?;
    let mut out = Vec::new();
    while let Some(message) = channel.wait().await {
        if let ChannelMsg::Data { data } = message {
            out.extend_from_slice(&data);
        }
    }
    Ok(String::from_utf8(out)?)
}

/// A ZIP as Korean Windows writes it: the name in CP949 bytes, with no UTF-8 flag. The writer only
/// takes text, so the name goes in as a stand-in of the same length and is swapped afterwards.
fn korean_zip() -> Result<Vec<u8>> {
    let (cp949, _, _) = encoding_rs::EUC_KR.encode(KOREAN_NAME);
    let stand_in = "@".repeat(cp949.len());
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    writer.start_file(stand_in.as_str(), options)?;
    writer.write_all("분기 결과 내용\n".as_bytes())?;
    writer.start_file("한글폴더/문서.txt", options)?;
    writer.write_all(b"utf-8 name\n")?;
    writer.start_file("inner.zip", options)?;
    writer.write_all(b"PK\x03\x04 not opened in place")?;
    let mut bytes = writer.finish()?.into_inner();
    let mut swapped = 0;
    for at in 0..bytes.len().saturating_sub(cp949.len()) {
        if bytes[at..].starts_with(stand_in.as_bytes()) {
            bytes[at..at + cp949.len()].copy_from_slice(&cp949);
            swapped += 1;
        }
    }
    assert_eq!(swapped, 2, "the local header and the directory entry");
    Ok(bytes)
}

fn tar_header(name: &str, kind: tar::EntryType, size: u64) -> tar::Header {
    let mut header = tar::Header::new_ustar();
    header.set_path(name).unwrap();
    header.set_entry_type(kind);
    header.set_size(size);
    header.set_mode(0o644);
    header.set_mtime(1_700_000_000);
    header.set_cksum();
    header
}

/// A gzipped tar as macOS writes it, with an AppleDouble file beside the real one, a link, and
/// enough entries for the list to arrive in several pieces.
fn mac_tar_gz(payload: &[u8]) -> Result<Vec<u8>> {
    let packed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut builder = tar::Builder::new(packed);
    let mut file = |name: &str, data: &[u8]| {
        let header = tar_header(name, tar::EntryType::Regular, data.len() as u64);
        builder.append(&header, data)
    };
    file(
        "docs/._readme.md",
        b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X",
    )?;
    file("docs/readme.md", "# 서버의 압축 파일\n".as_bytes())?;
    for index in 0..1200 {
        file(&format!("many/f{index}.txt"), b"")?;
    }
    file("payload.bin", payload)?;
    let mut link = tar_header("latest", tar::EntryType::Symlink, 0);
    link.set_link_name("../../etc/passwd")?;
    link.set_cksum();
    builder.append(&link, &[][..])?;
    Ok(builder.into_inner()?.finish()?)
}

async fn upload(manager: &Connections, id: &str, path: &str, bytes: &[u8]) -> Result<()> {
    let session = dachsterm::sftp::open(manager, id).await?;
    let mut file = session.create(path).await?;
    file.write_all(bytes).await?;
    file.shutdown().await?;
    Ok(())
}

fn json(read: &impl serde::Serialize) -> serde_json::Value {
    serde_json::to_value(read).unwrap()
}

pub async fn run(manager: &Arc<Connections>, id: &str) -> Result<()> {
    let root = format!("/tmp/dachsterm-archive-{} 한글", uuid::Uuid::new_v4());
    shell(manager, id, &format!("mkdir -p '{root}'")).await?;
    let options = serde_json::from_str("{}")?;

    let zipped = format!("{root}/korean.zip");
    upload(manager, id, &zipped, &korean_zip()?).await?;
    let listing = archive_view::remote_list(manager, id, &zipped, Stop::never(), |_| {}).await?;
    let names: Vec<&str> = listing.entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, [KOREAN_NAME, "한글폴더/문서.txt", "inner.zip"]);
    assert!(listing.local_times && !listing.truncated);
    let read = archive_view::remote_entry(manager, id, &zipped, KOREAN_NAME, &options).await?;
    assert_eq!(json(&read)["text"], "분기 결과 내용\n");
    let inner = archive_view::remote_entry(manager, id, &zipped, "inner.zip", &options).await?;
    assert_eq!(json(&inner)["kind"], "binary");
    let missing = archive_view::remote_entry(manager, id, &zipped, "none.txt", &options).await;
    assert_eq!(missing.err().as_deref(), Some(archive_view::MISSING.text()));
    println!(
        "PASS server ZIP list and entry read (CP949 and unflagged UTF-8 names, nested archive kept closed)"
    );

    let payload: Vec<u8> = (0..3_000_000u32).map(|at| (at % 251) as u8).collect();
    let packed = format!("{root}/mac.tar.gz");
    upload(manager, id, &packed, &mac_tar_gz(&payload)?).await?;
    let mut reports = Vec::new();
    let listing =
        archive_view::remote_list(manager, id, &packed, Stop::never(), |n| reports.push(n)).await?;
    // 1200 files, the readme, the payload and the link; the AppleDouble file is left out.
    assert_eq!(listing.entries.len(), 1203);
    assert!(!listing.local_times);
    assert!(listing.entries.iter().all(|e| e.name != "docs/._readme.md"));
    let link = listing.entries.iter().find(|e| e.name == "latest").unwrap();
    assert_eq!(link.kind, EntryKind::Link);
    assert!(reports.len() >= 3 && reports.windows(2).all(|pair| pair[0] < pair[1]));
    let read = archive_view::remote_entry(manager, id, &packed, "docs/readme.md", &options).await?;
    assert_eq!(json(&read)["text"], "# 서버의 압축 파일\n");
    let refused = archive_view::remote_entry(manager, id, &packed, "latest", &options).await;
    assert_eq!(
        refused.err().as_deref(),
        Some(archive_view::NOT_A_FILE.text())
    );
    let local = tempfile::tempdir()?;
    let target = local.path().join("payload.bin");
    archive_view::remote_export(manager, id, &packed, "payload.bin", &target).await?;
    assert_eq!(std::fs::read(&target)?, payload);
    println!(
        "PASS server tar.gz list in pieces, AppleDouble hidden, link not followed, entry read and 3MB export byte for byte"
    );

    use base64::Engine;
    let escaping = format!("{root}/escape.zip");
    let bytes = base64::engine::general_purpose::STANDARD.decode(ESCAPING_ZIP)?;
    upload(manager, id, &escaping, &bytes).await?;
    let listing = archive_view::remote_list(manager, id, &escaping, Stop::never(), |_| {}).await?;
    assert_eq!(listing.entries.len(), 1);
    assert_eq!(listing.entries[0].kind, EntryKind::Unsafe);
    assert_eq!(listing.entries[0].name, "../escape.txt");
    let refused =
        archive_view::remote_entry(manager, id, &escaping, "../escape.txt", &options).await;
    assert_eq!(refused.err().as_deref(), Some(archive_view::MISSING.text()));
    let absent = format!("{root}/없음.zip");
    let failed = archive_view::remote_list(manager, id, &absent, Stop::never(), |_| {}).await;
    assert_eq!(failed.err().as_deref(), Some(archive_view::NO_PATH.text()));
    println!("PASS server archive with an escaping name is listed as unopenable and never read");

    // A pipe nobody writes to: the helper waits in `open` and prints nothing, so only its closed
    // input can end it.
    let pipe = format!("{root}/never.tar.gz");
    shell(manager, id, &format!("mkfifo '{pipe}'")).await?;
    let count = format!("pgrep -fc '{HELPER_PROCESS}'");
    let (signal, stop) = Stop::signal();
    let listing = archive_view::remote_list(manager, id, &pipe, stop, |_| {});
    let stopping = async {
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            // The login shell may stay around its command, so one or two processes match.
            if shell(manager, id, &count).await?.trim() != "0" {
                signal.send_replace(true);
                return Ok(());
            }
        }
        Err("the helper never started".into())
    };
    let (stopped, started): (_, Result<()>) = tokio::join!(listing, stopping);
    started?;
    assert_eq!(stopped.err().as_deref(), Some(archive_view::STOPPED.text()));
    let mut left = String::new();
    for _ in 0..40 {
        left = shell(manager, id, &count).await?.trim().to_owned();
        if left == "0" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert_eq!(left, "0", "the helper is still running on the server");
    println!("PASS stopped server listing leaves no helper process");

    shell(manager, id, &format!("rm -rf '{root}'")).await?;
    Ok(())
}
