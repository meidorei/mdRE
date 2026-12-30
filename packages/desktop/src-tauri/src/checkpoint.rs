//! Optional binary transport for large window checkpoints. Small or very
//! large documents still use the normal JSON command, with no size change.
use crate::desktop::Host;
use flate2::bufread::GzDecoder;
use mdre::storage::Result;
use serde_json::Value;
use std::io::Read;
use tauri::{
    Manager, WebviewWindow,
    ipc::{InvokeBody, Request},
};

const MAX_CHECKPOINT_BYTES: usize = 8 * 1024 * 1024;

fn decode(data: &[u8], limit: usize) -> Result<Value> {
    let mut gzip = GzDecoder::new(data);
    let mut bytes = Vec::new();
    // Read through EOF so flate2 checks the trailer. Refuse truncated data,
    // concatenated members and oversized JSON before touching the session.
    gzip.by_ref()
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Invalid compressed checkpoint")?;
    if bytes.len() > limit || !gzip.get_ref().is_empty() {
        return Err("Invalid checkpoint size".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "Invalid checkpoint JSON".into())
}

#[tauri::command]
pub async fn desktop_checkpoint(window: WebviewWindow, request: Request<'_>) -> Result<Value> {
    #[cfg(feature = "parity-tests")]
    let _request = crate::test_timing::invoke("mt::state::checkpoint", &[]);
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Invalid binary body".into());
    };
    if data.len() > MAX_CHECKPOINT_BYTES {
        return Err("Invalid checkpoint size".into());
    }
    let packet = data.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let request = decode(&packet, MAX_CHECKPOINT_BYTES)?;
        // Only the existing checkpoint channel may use this transport.
        window
            .state::<Host>()
            .invoke(&window, "mt::state::checkpoint", vec![request])
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use std::io::Write;

    fn compress(input: &[u8]) -> Vec<u8> {
        let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
        gzip.write_all(input).unwrap();
        gzip.finish().unwrap()
    }

    #[test]
    fn preserves_the_entire_checkpoint_and_counts_utf8_bytes() {
        let original = serde_json::json!({
            "sequence": 7,
            "dirtyContents": [
                {"documentId": "a", "markdown": "## 标题\r\n\n- 📝\n  续行\n".repeat(5000)},
                {"documentId": "b", "markdown": "\0\\t\""}
            ]
        });
        let json = serde_json::to_vec(&original).unwrap();
        let packet = compress(&json);
        assert_eq!(decode(&packet, json.len()).unwrap(), original);
        assert!(decode(&packet, json.len() - 1).is_err());
    }

    #[test]
    fn rejects_incomplete_corrupt_or_appended_requests() {
        let mut data = compress(br#"{"sequence":1}"#);
        let size = data.len();
        for end in [0, size / 2, size - 1] {
            assert!(decode(&data[..end], MAX_CHECKPOINT_BYTES).is_err());
        }
        assert!(decode(&data.repeat(2), MAX_CHECKPOINT_BYTES).is_err());
        data[size - 8] ^= 1;
        assert!(decode(&data, MAX_CHECKPOINT_BYTES).is_err());
        assert!(decode(&compress(b"{}{}"), MAX_CHECKPOINT_BYTES).is_err());
    }
}
