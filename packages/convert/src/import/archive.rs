//! Read only the non-encrypted ZIP32 store/deflate subset used by office
//! documents and ebooks. Never extract an entry onto the host filesystem.
use crate::invalid;
use flate2::{Crc, bufread::DeflateDecoder};
use std::{
    collections::HashMap,
    io::{self, Cursor, Read, Result},
};
use zip::{
    CompressionMethod, ZipArchive,
    read::{ArchiveOffset, Config},
};

const MAX_ENTRIES: usize = 8192;
const MAX_PART: usize = 48 * 1024 * 1024;
const MAX_TOTAL: usize = 160 * 1024 * 1024;

fn bad() -> io::Error {
    invalid("Malformed or unsupported ZIP document")
}

fn slice(data: &[u8], pos: usize, count: usize) -> Result<&[u8]> {
    data.get(pos..pos.checked_add(count).ok_or_else(bad)?)
        .ok_or_else(bad)
}

fn short(data: &[u8], pos: usize) -> Result<u16> {
    Ok(u16::from_le_bytes(slice(data, pos, 2)?.try_into().unwrap()))
}
fn long(data: &[u8], pos: usize) -> Result<u32> {
    Ok(u32::from_le_bytes(slice(data, pos, 4)?.try_into().unwrap()))
}

pub(super) struct Archive(HashMap<String, Vec<u8>>);

impl Archive {
    pub fn open(data: &[u8]) -> Result<Self> {
        let end = (data.len().saturating_sub(22 + 65535)
            ..=data.len().checked_sub(22).ok_or_else(bad)?)
            .rev()
            .find(|&i| {
                &data[i..i + 4] == b"PK\x05\x06"
                    && short(data, i + 20).is_ok_and(|len| i + 22 + usize::from(len) == data.len())
            })
            .ok_or_else(bad)?;
        let count = usize::from(short(data, end + 10)?);
        if count == 0
            || count > MAX_ENTRIES
            || long(data, end + 4)? != 0
            || usize::from(short(data, end + 8)?) != count
        {
            return Err(bad());
        }
        let directory = long(data, end + 16)? as usize;
        if directory.checked_add(long(data, end + 12)? as usize) != Some(end) {
            return Err(bad());
        }
        // Cap the entry count before letting the ZIP library allocate
        // metadata. Office packages are single-disk, with no prepended stub.
        let mut archive = ZipArchive::with_config(
            Config {
                archive_offset: ArchiveOffset::Known(0),
            },
            Cursor::new(data),
        )
        .map_err(|_| bad())?;
        if archive.len() != count || archive.central_directory_start() != directory as u64 {
            return Err(bad());
        }
        // Compare all local/central headers, including Unicode path fields,
        // duplicate and overlapping entries and unlisted local records.
        archive.validate_header_consistency().map_err(|_| bad())?;
        let locals = &data[..directory];
        let mut total = 0;
        let mut entries = HashMap::with_capacity(count);
        let mut ranges = Vec::with_capacity(count);
        for index in 0..count {
            // Raw access lets us verify the entire compressed stream, even
            // if a reader would otherwise stop at an early end-of-stream.
            let member = archive.by_index_raw(index).map_err(|_| bad())?;
            let flags = member.flags().as_u16();
            let method = member.compression();
            let size = usize::try_from(member.size()).map_err(|_| bad())?;
            let packed = usize::try_from(member.compressed_size()).map_err(|_| bad())?;
            let local = usize::try_from(member.header_start()).map_err(|_| bad())?;
            let start = usize::try_from(member.data_start().ok_or_else(bad)?).map_err(|_| bad())?;
            let checksum = member.crc32();
            if flags & !0x080e != 0
                || member.encrypted()
                || member.is_symlink()
                || !matches!(
                    method,
                    CompressionMethod::Stored | CompressionMethod::Deflated
                )
                || size > MAX_PART
                || size > MAX_TOTAL - total
                || member.name_raw().len() > 4096
                || short(locals, local + 6)? != flags
            {
                return Err(invalid("Encrypted, unsupported or oversized ZIP entry"));
            }
            let name = str::from_utf8(member.name_raw()).map_err(|_| bad())?;
            let path = name.strip_suffix('/').unwrap_or(name);
            if path.split('/').any(|s| matches!(s, "" | "." | ".."))
                || path.contains(['\\', ':'])
                || path.chars().any(char::is_control)
                || entries.contains_key(name)
            {
                return Err(invalid("Invalid or duplicate archive path"));
            }
            let raw = slice(locals, start, packed)?;
            let finish = start + packed;
            // Streaming ZIP32 producers may include or omit the descriptor
            // signature. Verify the on-disk descriptor in either case.
            let mut end = finish;
            if member.flags().is_using_data_descriptor() {
                let meta = finish
                    + if slice(locals, finish, 4)? == b"PK\x07\x08" {
                        4
                    } else {
                        0
                    };
                if long(locals, meta)? != checksum
                    || long(locals, meta + 4)? as usize != packed
                    || long(locals, meta + 8)? as usize != size
                {
                    return Err(bad());
                }
                end = meta + 12;
            }
            ranges.push((local, end));
            let data = if method == CompressionMethod::Deflated {
                let mut reader = DeflateDecoder::new(raw).take((size + 1) as u64);
                let mut buf = Vec::with_capacity(size.min(65536));
                reader.read_to_end(&mut buf)?;
                if reader.get_ref().total_in() != packed as u64 {
                    return Err(bad());
                }
                buf
            } else {
                if packed != size {
                    return Err(bad());
                }
                raw.to_vec()
            };
            let mut crc = Crc::new();
            crc.update(&data);
            if data.len() != size || crc.sum() != checksum {
                return Err(invalid("Damaged document entry"));
            }
            total += size;
            entries.insert(name.to_owned(), data);
        }
        ranges.sort_unstable();
        if ranges.windows(2).any(|pair| pair[0].1 > pair[1].0) {
            return Err(bad());
        }
        Ok(Self(entries))
    }

    pub fn get(&self, path: &str) -> Option<&[u8]> {
        self.0.get(path).map(Vec::as_slice)
    }
    pub fn require(&self, path: &str) -> Result<&[u8]> {
        self.get(path)
            .ok_or_else(|| invalid(format!("Missing package part: {path}")))
    }
    pub fn text(&self, path: &str) -> Result<&str> {
        str::from_utf8(self.require(path)?)
            .map(|s| s.trim_start_matches('\u{feff}'))
            .map_err(|_| invalid("Expected UTF-8 in document package"))
    }
}

/// Resolve a relationship relative to a package member. A leading slash
/// names the package root. Never consult the network or the local filesystem.
pub(super) fn resolve(part: &str, href: &str) -> Result<String> {
    let href = href.split(['?', '#']).next().unwrap_or_default();
    let path = percent_encoding::percent_decode_str(href)
        .decode_utf8()
        .map_err(|_| invalid("Invalid package URI"))?;
    if path.starts_with("//")
        || path.contains([':', '\\'])
        || path.chars().any(char::is_control)
        || path.len() > 4096
    {
        return Err(invalid("Expected a package-local reference"));
    }
    let mut parts: Vec<_> = if path.starts_with('/') {
        vec![]
    } else {
        part.split('/').collect()
    };
    parts.pop();
    for elem in path.split('/') {
        match elem {
            "" | "." => {}
            ".." => {
                parts.pop().ok_or_else(|| invalid("Invalid package path"))?;
            }
            _ => parts.push(elem),
        }
    }
    if parts.is_empty() {
        return Err(invalid("Empty package reference"));
    }
    Ok(parts.join("/"))
}
