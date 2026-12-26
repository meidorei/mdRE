//! Native desktop services. The library has no webview lifecycle dependency so
//! file and recovery tests can run on disposable profiles without opening a window.
pub mod dictionary;
pub mod documents;
pub mod filesystem;
pub mod markdown;
pub mod pandoc;
pub mod profile;
pub mod search;
pub mod session;
pub mod settings;
pub mod storage;
pub mod tree;
