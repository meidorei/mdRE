use base64::{Engine, engine::general_purpose::STANDARD};
use mdre::storage::Result;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use windows::Win32::Security::Cryptography::*;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const PUBLIC: &str = include_str!("../../update-public.key");
pub const REPO: &str = "meidorei/mdRE";
pub const LIMIT: u64 = 256 * 1024 * 1024;

#[derive(Clone, Deserialize, Serialize)]
pub struct Envelope {
    pub payload: String,
    pub signature: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub repo: String,
    pub arch: String,
    pub version: String,
    pub size: u64,
    pub sha256: String,
    pub package_hash: String,
}

// Only stable vX.Y.Z releases. A development build can move to its final X.Y.Z.
fn version(s: &str) -> Option<[u32; 3]> {
    let mut parts = s.split('.');
    let mut out = [0; 3];
    for n in &mut out {
        let part = parts.next()?;
        *n = part.parse().ok()?;
        if n.to_string() != part {
            return None;
        }
    }
    parts.next().is_none().then_some(out)
}

// A locally installed development build can have highlights, but the remote
// feed can only offer stable versions. Final releases sort after prereleases.
fn local(s: &str) -> Result<([u32; 3], bool)> {
    let (base, pre) = s.split_once('-').unwrap_or((s, ""));
    Ok((version(base).ok_or("version")?, pre.is_empty()))
}

pub fn upgraded(installed: &str, previous: &str) -> Result<bool> {
    Ok(local(installed)? > local(previous)?)
}

pub fn newer(candidate: &str, current: &str) -> Result<bool> {
    Ok((version(candidate).ok_or("version")?, true) > local(current)?)
}

fn hash_string(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Release {
    pub fn url(&self) -> String {
        let v = &self.version;
        format!("https://github.com/{REPO}/releases/download/v{v}/mdRE-Tauri-{v}-win-x64-setup.exe")
    }
}

impl Envelope {
    pub fn verify(&self, public: &str) -> Result<Release> {
        let public = STANDARD.decode(public.trim()).map_err(|_| "key")?;
        let sig = STANDARD.decode(&self.signature).map_err(|_| "signature")?;
        if public.len() != 64 || sig.len() != 64 || !verify(&public, self.payload.as_bytes(), &sig)
        {
            return Err("signature".into());
        }
        let info: Release = serde_json::from_str(&self.payload).map_err(|_| "manifest")?;
        if info.repo != REPO
            || info.arch != "x64"
            || version(&info.version).is_none()
            || !(1..=LIMIT).contains(&info.size)
            || !hash_string(&info.sha256)
            || !hash_string(&info.package_hash)
        {
            return Err("manifest".into());
        }
        Ok(info)
    }
}

// Windows CNG's ECC public blob has a little-endian header followed by
// big-endian X and Y. Signatures use fixed-length IEEE P1363 r || s.
fn verify(public: &[u8], payload: &[u8], signature: &[u8]) -> bool {
    let mut blob = BCRYPT_ECDSA_PUBLIC_P256_MAGIC.to_le_bytes().to_vec();
    blob.extend(32u32.to_le_bytes());
    blob.extend(public);
    let mut alg = BCRYPT_ALG_HANDLE::default();
    let mut key = BCRYPT_KEY_HANDLE::default();
    unsafe {
        if BCryptOpenAlgorithmProvider(
            &mut alg,
            BCRYPT_ECDSA_P256_ALGORITHM,
            None,
            Default::default(),
        )
        .is_err()
        {
            return false;
        }
        let imported =
            BCryptImportKeyPair(alg, None, BCRYPT_ECCPUBLIC_BLOB, &mut key, &blob, 0).is_ok();
        let valid = imported
            && BCryptVerifySignature(
                key,
                None,
                &Sha256::digest(payload),
                signature,
                Default::default(),
            )
            .is_ok();
        if imported {
            let _ = BCryptDestroyKey(key);
        }
        let _ = BCryptCloseAlgorithmProvider(alg, 0);
        valid
    }
}

pub fn hash(mut reader: impl Read) -> std::io::Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut reader, &mut h)?;
    Ok(format!("{:x}", h.finalize()))
}

#[cfg(test)]
pub(super) fn signed_setup() -> (&'static str, Envelope) {
    // Public interoperability vector from scripts/release.mjs. The throwaway
    // key used to sign this fixture was never written to disk.
    let public =
        "ALssJz14cmsUodJoOHHSEjIr75bQV2+seDgAfmYdZXOTykIYyY6lHdozAzPp13iXRZk7e/P+mGck3ZKN49j+6Q==";
    let env = Envelope {
        payload: r#"{"repo":"meidorei/mdRE","arch":"x64","version":"2.4.5","size":5,"sha256":"8fb6d5f37e8055ce720bd0b1d56587f88c0071f285966ba17e72b2b12672aa73","packageHash":"b9ebd0cdee484d23782675fd1ca7a36f3b874a8f7c9b2346a3cbc5364291bbaf"}"#.into(),
        signature: "IdMqYEKg8vp6YMm1VbJ0YG0lEEZwyDtqdav0YfpIYk5Me+R0ErKmhFi5/UAmc8zCNmZpVlt0kITbo23eDfK8Hw==".into(),
    };
    (public, env)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_node_p1363_signature_but_never_changed_payload_or_wrong_key() {
        let (public, mut env) = signed_setup();
        let release = env.verify(public).unwrap();
        assert_eq!(release.sha256, hash(&b"setup"[..]).unwrap());
        assert_eq!(
            release.url(),
            "https://github.com/meidorei/mdRE/releases/download/v2.4.5/mdRE-Tauri-2.4.5-win-x64-setup.exe"
        );
        assert!(env.verify("").is_err());
        assert!(env.verify(&STANDARD.encode([0; 64])).is_err());
        env.payload = env.payload.replace("2.4.5", "9.9.9");
        assert!(env.verify(public).is_err());
    }

    #[test]
    fn stable_only() {
        assert!(upgraded("1.1.0-dev", "1.0.0").unwrap());
        assert!(!upgraded("1.0.0-dev", "1.0.0-dev").unwrap());
        assert!(!upgraded("1.0.0-dev", "1.0.0").unwrap());
        assert!(newer("1.10.0", "1.9.9").unwrap());
        assert!(newer("1.0.0", "1.0.0-dev").unwrap());
        assert!(!newer("1.0.0", "1.0.0").unwrap());
        assert!(!newer("1.0.0", "1.1.0-dev").unwrap());
        for invalid in [
            "1.0",
            "1.2.3-beta",
            "1.0.3/evil",
            "01.2.3",
            "1.1.+1",
            "1.0.0.1",
        ] {
            assert!(newer(invalid, "1.0.0").is_err());
        }
    }
}
