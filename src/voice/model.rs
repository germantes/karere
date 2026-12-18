//! On-demand download of the multilingual whisper.cpp ggml models.
//!
//! Files land in the directory the caller passes (the app data dir). A sibling
//! `.sha256` file records the digest checked at download time so later
//! transcriptions do not re-hash a few hundred megabytes. English-only
//! `.en` models are intentionally not offered: Spanish has to work.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};

use super::Fail;

/// Hugging Face copies of the official ggml weights. Sizes and SHA-256 are the
/// published ggml-base.bin / ggml-small.bin blobs (multilingual, not `.en`).
const BASE_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin";
const SMALL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin";
const BASE_SHA256: &str = "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe";
const SMALL_SHA256: &str = "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b";
const BASE_LEN: u64 = 147_951_465;
const SMALL_LEN: u64 = 487_601_967;

const USER_AGENT: &str = "Karere (local voice transcription)";

/// Which ggml file to load. Unknown settings fall back to `small`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ModelChoice {
    Base,
    Small,
}

impl ModelChoice {
    pub(crate) const ALL: [ModelChoice; 2] = [ModelChoice::Base, ModelChoice::Small];

    pub(crate) fn parse(value: &str) -> Self {
        match value {
            "base" => Self::Base,
            _ => Self::Small,
        }
    }

    pub(crate) fn as_setting(self) -> &'static str {
        match self {
            Self::Base => "base",
            Self::Small => "small",
        }
    }

    fn file_name(self) -> &'static str {
        match self {
            Self::Base => "ggml-base.bin",
            Self::Small => "ggml-small.bin",
        }
    }

    fn url(self) -> &'static str {
        match self {
            Self::Base => BASE_URL,
            Self::Small => SMALL_URL,
        }
    }

    fn sha256(self) -> &'static str {
        match self {
            Self::Base => BASE_SHA256,
            Self::Small => SMALL_SHA256,
        }
    }

    fn byte_len(self) -> u64 {
        match self {
            Self::Base => BASE_LEN,
            Self::Small => SMALL_LEN,
        }
    }
}

pub(crate) fn model_path(dir: &Path, model: ModelChoice) -> PathBuf {
    dir.join(model.file_name())
}

fn sidecar_path(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|s| s.to_os_string())
        .unwrap_or_default();
    name.push(".sha256");
    path.with_file_name(name)
}

/// `true` when `dir` already holds this model and its digest checks out.
pub(crate) fn is_ready(dir: &Path, model: ModelChoice) -> bool {
    verified(&model_path(dir, model), model)
}

/// Return a verified model file, downloading it when it is missing or the
/// stored digest does not match.
pub(crate) fn ensure_model(dir: &Path, model: ModelChoice) -> Result<PathBuf, Fail> {
    fs::create_dir_all(dir).map_err(|e| {
        log::warn!("voice model dir {}: {e}", dir.display());
        Fail::Download
    })?;
    let path = model_path(dir, model);
    if verified(&path, model) {
        return Ok(path);
    }
    if path.exists() {
        log::warn!(
            "voice model {} failed verification; downloading again",
            path.display()
        );
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(sidecar_path(&path));
    }
    download(&path, model)?;
    if verified(&path, model) {
        Ok(path)
    } else {
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(sidecar_path(&path));
        Err(Fail::BadModel)
    }
}

fn verified(path: &Path, model: ModelChoice) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if meta.len() != model.byte_len() {
        return false;
    }
    let side = sidecar_path(path);
    if let Ok(text) = fs::read_to_string(&side)
        && text.trim() == model.sha256()
    {
        return true;
    }
    match hash_file(path) {
        Ok(digest) if digest == model.sha256() => {
            let _ = fs::write(&side, format!("{digest}\n"));
            true
        }
        Ok(_) => false,
        Err(e) => {
            log::warn!("voice model hash {}: {e}", path.display());
            false
        }
    }
}

fn download(path: &Path, model: ModelChoice) -> Result<(), Fail> {
    let partial = path.with_extension("partial");
    let result = (|| {
        let config = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20 * 60)))
            .build();
        let agent = ureq::Agent::new_with_config(config);
        let mut response = agent
            .get(model.url())
            .header("user-agent", USER_AGENT)
            .call()
            .map_err(|e| {
                log::warn!("voice model download failed: {e}");
                Fail::Download
            })?;
        let mut reader = response.body_mut().as_reader();
        let mut file = File::create(&partial).map_err(|e| {
            log::warn!("voice model create {}: {e}", partial.display());
            Fail::Download
        })?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| {
                log::warn!("voice model read: {e}");
                Fail::Download
            })?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(|e| {
                log::warn!("voice model write: {e}");
                Fail::Download
            })?;
            hasher.update(&buf[..n]);
            total += n as u64;
            // A hostile or truncated response must not fill the disk.
            if total > model.byte_len().saturating_add(1024) {
                log::warn!("voice model download exceeded expected size");
                return Err(Fail::BadModel);
            }
        }
        file.flush().ok();
        drop(file);
        let digest = hex_encode(&hasher.finalize());
        if total != model.byte_len() {
            log::warn!(
                "voice model size mismatch (got {total} bytes, expected {})",
                model.byte_len()
            );
            return Err(Fail::BadModel);
        }
        // The digest is checked before the partial file becomes the model.
        commit_partial(&partial, path, &digest, model.sha256())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// Publish `partial` as `dest` only when `digest` is the pinned SHA-256.
/// A mismatch deletes the partial and leaves no model file.
pub(crate) fn commit_partial(
    partial: &Path,
    dest: &Path,
    digest: &str,
    expected: &str,
) -> Result<(), Fail> {
    if digest != expected {
        log::warn!("voice model digest mismatch");
        let _ = fs::remove_file(partial);
        let _ = fs::remove_file(dest);
        return Err(Fail::BadModel);
    }
    fs::rename(partial, dest).map_err(|e| {
        log::warn!("voice model rename: {e}");
        let _ = fs::remove_file(partial);
        Fail::Download
    })?;
    let _ = fs::write(sidecar_path(dest), format!("{digest}\n"));
    Ok(())
}

/// Models currently stored in `dir`, with their sizes. Missing files are omitted.
pub(crate) fn installed(dir: &Path) -> Vec<(ModelChoice, u64)> {
    ModelChoice::ALL
        .into_iter()
        .filter_map(|choice| {
            let meta = fs::metadata(model_path(dir, choice)).ok()?;
            if !meta.is_file() {
                return None;
            }
            Some((choice, meta.len()))
        })
        .collect()
}

/// Delete every downloaded model, its digest sidecar, and any partial download.
/// Returns the number of model files removed. Audio and transcripts are not stored here.
pub(crate) fn delete_all(dir: &Path) -> usize {
    let mut removed = 0usize;
    for choice in ModelChoice::ALL {
        let path = model_path(dir, choice);
        if path.is_file() {
            removed += 1;
        }
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(sidecar_path(&path));
        let _ = fs::remove_file(path.with_extension("partial"));
    }
    removed
}

fn hash_file(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_encode(&hasher.finalize()))
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    hex_encode(&Sha256::digest(bytes))
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0xf) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_model_setting() {
        assert_eq!(ModelChoice::parse("base"), ModelChoice::Base);
        assert_eq!(ModelChoice::parse("small"), ModelChoice::Small);
        assert_eq!(ModelChoice::parse("nope"), ModelChoice::Small);
        assert_eq!(ModelChoice::Base.as_setting(), "base");
        assert_eq!(ModelChoice::Small.file_name(), "ggml-small.bin");
    }

    #[test]
    fn sha256_of_abc() {
        // RFC 6234 / FIPS 180-4 test vector.
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn mismatch_removes_the_partial_and_does_not_publish() {
        let dir = std::env::temp_dir().join(format!("karere-voice-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let partial = dir.join("ggml-base.bin.partial");
        let dest = dir.join("ggml-base.bin");
        fs::write(&partial, b"corrupt").unwrap();
        let err = commit_partial(&partial, &dest, "deadbeef", BASE_SHA256).unwrap_err();
        assert_eq!(err, Fail::BadModel);
        assert!(!partial.exists());
        assert!(!dest.exists());

        fs::write(&partial, b"weights").unwrap();
        commit_partial(&partial, &dest, BASE_SHA256, BASE_SHA256).unwrap();
        assert!(!partial.exists());
        assert_eq!(fs::read(&dest).unwrap(), b"weights");
        assert!(sidecar_path(&dest).is_file());

        assert_eq!(installed(&dir), vec![(ModelChoice::Base, 7)]);
        assert_eq!(delete_all(&dir), 1);
        assert!(installed(&dir).is_empty());
        assert!(!dest.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn published_digests_are_64_hex_chars() {
        for model in [ModelChoice::Base, ModelChoice::Small] {
            assert_eq!(model.sha256().len(), 64);
            assert!(model.sha256().chars().all(|c| c.is_ascii_hexdigit()));
            assert!(model.byte_len() > 1_000_000);
            assert!(model.url().starts_with("https://huggingface.co/"));
            assert!(!model.file_name().contains(".en"));
        }
    }
}
