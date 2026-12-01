//! Archives built in memory for the tests, with what a real tool would not write: names in any
//! bytes, sizes that lie, an encryption flag with nothing encrypted.
use flate2::{Compression, Crc, write::DeflateEncoder, write::GzEncoder};
use std::io::Write;

/// 2024-02-29 12:34:56 as a ZIP stores it.
const DOS_DATE: u16 = ((2024 - 1980) << 9) | (2 << 5) | 29;
const DOS_TIME: u16 = (12 << 11) | (34 << 5) | (56 / 2);

pub struct ZipEntry {
    name: Vec<u8>,
    data: Vec<u8>,
    flags: u16,
    method: u16,
    mode: u32,
    declared: Option<u32>,
}

impl ZipEntry {
    pub fn file(name: &str, data: &[u8]) -> Self {
        Self::raw(name.as_bytes(), data)
    }
    /// A name in bytes of any encoding. The UTF-8 flag is off unless `utf8` sets it.
    pub fn raw(name: &[u8], data: &[u8]) -> Self {
        Self {
            name: name.to_vec(),
            data: data.to_vec(),
            flags: 0,
            method: 0,
            mode: 0,
            declared: None,
        }
    }
    pub fn utf8(mut self) -> Self {
        self.flags |= 0x800;
        self
    }
    /// Only the flag: the bytes stay as they are.
    pub fn encrypted(mut self) -> Self {
        self.flags |= 1;
        self
    }
    pub fn deflated(mut self) -> Self {
        self.method = 8;
        self
    }
    /// A method number, with the bytes stored as they are.
    pub fn method(mut self, method: u16) -> Self {
        self.method = method;
        self
    }
    /// A Unix mode, type bits included. The entry then says it was made on Unix.
    pub fn mode(mut self, mode: u32) -> Self {
        self.mode = mode;
        self
    }
    /// The unpacked size the headers claim, whatever the bytes hold.
    pub fn declaring(mut self, size: u32) -> Self {
        self.declared = Some(size);
        self
    }
}

fn u16le(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}
fn u32le(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

pub fn zip(entries: &[ZipEntry]) -> Vec<u8> {
    let (mut out, mut directory) = (Vec::new(), Vec::new());
    for entry in entries {
        let packed = if entry.method == 8 {
            let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(&entry.data).unwrap();
            encoder.finish().unwrap()
        } else {
            entry.data.clone()
        };
        let mut crc = Crc::new();
        crc.update(&entry.data);
        let size = entry.declared.unwrap_or(entry.data.len() as u32);
        let offset = out.len() as u32;
        let mut shared = Vec::new();
        u16le(&mut shared, 20);
        u16le(&mut shared, entry.flags);
        u16le(&mut shared, entry.method);
        u16le(&mut shared, DOS_TIME);
        u16le(&mut shared, DOS_DATE);
        u32le(&mut shared, crc.sum());
        u32le(&mut shared, packed.len() as u32);
        u32le(&mut shared, size);
        u16le(&mut shared, entry.name.len() as u16);
        u16le(&mut shared, 0);
        u32le(&mut out, 0x0403_4b50);
        out.extend_from_slice(&shared);
        out.extend_from_slice(&entry.name);
        out.extend_from_slice(&packed);
        u32le(&mut directory, 0x0201_4b50);
        u16le(
            &mut directory,
            if entry.mode == 0 { 20 } else { (3 << 8) | 20 },
        );
        directory.extend_from_slice(&shared);
        u16le(&mut directory, 0);
        u16le(&mut directory, 0);
        u16le(&mut directory, 0);
        u32le(&mut directory, entry.mode << 16);
        u32le(&mut directory, offset);
        directory.extend_from_slice(&entry.name);
    }
    let start = out.len() as u32;
    out.extend_from_slice(&directory);
    u32le(&mut out, 0x0605_4b50);
    u16le(&mut out, 0);
    u16le(&mut out, 0);
    u16le(&mut out, entries.len() as u16);
    u16le(&mut out, entries.len() as u16);
    u32le(&mut out, directory.len() as u32);
    u32le(&mut out, start);
    u16le(&mut out, 0);
    out
}

/// A tar from what `build` appends.
pub fn tar(build: impl FnOnce(&mut tar::Builder<Vec<u8>>)) -> Vec<u8> {
    let mut builder = tar::Builder::new(Vec::new());
    build(&mut builder);
    builder.into_inner().unwrap()
}

/// A plain header for `name`, whose bytes go in as they are: no check, no long-name record.
pub fn tar_header(name: &[u8], kind: tar::EntryType, size: u64) -> tar::Header {
    let mut header = tar::Header::new_ustar();
    header.as_old_mut().name[..name.len()].copy_from_slice(name);
    header.set_entry_type(kind);
    header.set_size(size);
    header.set_mode(0o644);
    header.set_mtime(1_700_000_000);
    header.set_cksum();
    header
}

pub fn file(builder: &mut tar::Builder<Vec<u8>>, name: &str, data: &[u8]) {
    let header = tar_header(name.as_bytes(), tar::EntryType::Regular, data.len() as u64);
    builder.append(&header, data).unwrap();
}

pub fn gz(bytes: &[u8]) -> Vec<u8> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(bytes).unwrap();
    encoder.finish().unwrap()
}
