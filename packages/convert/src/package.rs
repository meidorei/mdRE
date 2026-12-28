//! In-memory ZIP writer for the three packaged formats. Only the format
//! writers provide member names, never a source filename or external URL.
use std::io::{self, Cursor, Write};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

pub(super) struct Package(ZipWriter<Cursor<Vec<u8>>>);

impl Default for Package {
    fn default() -> Self {
        Self(ZipWriter::new(Cursor::new(Vec::new())))
    }
}

impl Package {
    pub fn epub() -> io::Result<Self> {
        Self::with_type("application/epub+zip")
    }

    /// Both EPUB and ODT require an uncompressed first member containing
    /// the exact ASCII media type, with no extra field in its local header.
    pub fn with_type(mime: &str) -> io::Result<Self> {
        let mut package = Self::default();
        package.stored("mimetype", mime.as_bytes())?;
        Ok(package)
    }

    pub fn xml(&mut self, name: &str, xml: &str) -> io::Result<()> {
        let options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .compression_level(Some(1));
        self.0.start_file(name, options)?;
        self.0.write_all(xml.as_bytes())
    }

    pub fn image(&mut self, path: &str, data: &[u8]) -> io::Result<()> {
        self.stored(path, data)
    }

    fn stored(&mut self, name: &str, bytes: &[u8]) -> io::Result<()> {
        self.0.start_file(
            name,
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )?;
        self.0.write_all(bytes)
    }

    pub fn finish(self) -> io::Result<Vec<u8>> {
        Ok(self.0.finish()?.into_inner())
    }
}
