use std::path::PathBuf;
use sha2::{Digest, Sha256};
use super::types::ClymatteModelIdentity;
use tauri::{AppHandle, Manager};

const MAX_CACHE_COMPONENT_LEN: usize = 128;

fn validate_cache_component(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} cannot be empty"));
    }
    if trimmed.len() > MAX_CACHE_COMPONENT_LEN {
        return Err(format!("{label} is too long"));
    }
    if !trimmed
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
    {
        return Err(format!("{label} contains unsupported characters"));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn resolve_matte_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(mgr) = crate::disk_cache::get_global_disk_cache() {
        let matte_dir = mgr
            .root_dir()
            .join(crate::disk_cache::CacheNamespace::RotoscopeMattes.as_str());
        if !matte_dir.exists() {
            std::fs::create_dir_all(&matte_dir)
                .map_err(|e| format!("Failed to create mattes cache dir: {e}"))?;
        }
        return Ok(matte_dir);
    }
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Failed to get app cache dir: {e}"))?;
    let matte_dir = cache_dir.join("clypra_cache").join("mattes");
    if !matte_dir.exists() {
        std::fs::create_dir_all(&matte_dir)
            .map_err(|e| format!("Failed to create mattes cache dir: {e}"))?;
    }
    Ok(matte_dir)
}

pub(crate) fn resolve_matte_path(
    app: &AppHandle,
    clip_id: &str,
    clip_hash: Option<&str>,
) -> Result<PathBuf, String> {
    let dir = resolve_matte_dir(app)?;
    let clip_id = validate_cache_component(clip_id, "Clip ID")?;
    let file_name = if let Some(hash) = clip_hash {
        if !hash.trim().is_empty() {
            format!("{}.clymatte", validate_cache_component(hash, "Clip hash")?)
        } else {
            format!("{clip_id}.clymatte")
        }
    } else {
        format!("{clip_id}.clymatte")
    };
    Ok(dir.join(file_name))
}

pub(crate) fn validate_custom_matte_path(
    app: &AppHandle,
    raw_path: &str,
) -> Result<PathBuf, String> {
    if raw_path.trim().is_empty() {
        return Err("Matte path cannot be empty".to_string());
    }
    let candidate = PathBuf::from(raw_path);
    if candidate
        .extension()
        .and_then(|extension| extension.to_str())
        != Some("clymatte")
    {
        return Err("Matte path must use the .clymatte extension".to_string());
    }

    let root = resolve_matte_dir(app)?
        .canonicalize()
        .map_err(|e| format!("Failed to resolve matte cache directory: {e}"))?;
    let resolved = candidate
        .canonicalize()
        .map_err(|e| format!("Failed to resolve matte path: {e}"))?;
    if !resolved.starts_with(&root) {
        return Err("Matte path must be inside the Clypra matte cache".to_string());
    }
    Ok(resolved)
}

pub(crate) fn parse_hash_32(hex_or_str: Option<&str>) -> [u8; 32] {
    let mut out = [0u8; 32];
    if let Some(s) = hex_or_str {
        let bytes = s.as_bytes();
        if bytes.len() == 64 {
            let mut decoded = [0u8; 32];
            let hex_value = |byte: u8| match byte {
                b'0'..=b'9' => Some(byte - b'0'),
                b'a'..=b'f' => Some(byte - b'a' + 10),
                b'A'..=b'F' => Some(byte - b'A' + 10),
                _ => None,
            };
            let valid = bytes.as_chunks::<2>().0.iter().enumerate().all(|(index, pair)| {
                let high = hex_value(pair[0]);
                let low = hex_value(pair[1]);
                match (high, low) {
                    (Some(high), Some(low)) => {
                        decoded[index] = (high << 4) | low;
                        true
                    }
                    _ => false,
                }
            });
            if valid {
                return decoded;
            }
        }
        let len = bytes.len().min(32);
        out[..len].copy_from_slice(&bytes[..len]);
    }
    out
}

pub(crate) fn model_identity_signature(identity: &ClymatteModelIdentity) -> Result<[u8; 32], String> {
    if identity.schema_version != 1
        || identity.model_id.trim().is_empty()
        || identity.checkpoint_sha256.len() != 64
        || identity.runtime.trim().is_empty()
        || identity.preprocessing.trim().is_empty()
        || identity.post_process_version.trim().is_empty()
        || identity.quality_profile.trim().is_empty()
    {
        return Err("Invalid subject matte model identity".to_string());
    }
    let canonical = serde_json::to_string(identity)
        .map_err(|error| format!("Failed to canonicalize subject matte model identity: {error}"))?;
    let digest = Sha256::digest(canonical.as_bytes());
    Ok(digest.into())
}

pub(crate) fn model_signature_matches(
    actual: &[u8; 32],
    expected: Option<&str>,
) -> bool {
    expected
        .map(|signature| parse_hash_32(Some(signature)) == *actual)
        .unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use super::{model_identity_signature, model_signature_matches, parse_hash_32, validate_cache_component};
    use crate::commands::native_clymatte::types::ClymatteModelIdentity;

    #[test]
    fn cache_components_reject_path_traversal_and_separators() {
        assert!(validate_cache_component("../outside", "clip").is_err());
        assert!(validate_cache_component("nested/value", "clip").is_err());
        assert!(validate_cache_component("nested\\value", "clip").is_err());
    }

    #[test]
    fn cache_components_accept_stable_identifiers() {
        assert_eq!(
            validate_cache_component("clip-01_A", "clip").unwrap(),
            "clip-01_A"
        );
    }

    #[test]
    fn parses_hex_model_signatures_without_breaking_legacy_strings() {
        let parsed = parse_hash_32(Some(
            "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
        ));
        assert_eq!(parsed[0], 0);
        assert_eq!(parsed[31], 31);
        assert_eq!(&parse_hash_32(Some("legacy"))[..6], b"legacy");
    }

    #[test]
    fn canonical_model_identity_changes_when_runtime_changes() {
        let mut identity = ClymatteModelIdentity {
            schema_version: 1,
            model_id: "modnet-photographic".to_string(),
            checkpoint_sha256: "a".repeat(64),
            runtime: "onnxruntime-cpu".to_string(),
            preprocessing: "rgb-minus1-1-nearest-v1-512".to_string(),
            post_process_version: "native-r8-v2-temporal-v3".to_string(),
            quality_profile: "balanced".to_string(),
        };
        let first = model_identity_signature(&identity).unwrap();
        identity.runtime = "onnxruntime-coreml".to_string();
        let second = model_identity_signature(&identity).unwrap();
        assert_ne!(first, second);
    }

    #[test]
    fn stale_identity_never_matches_an_existing_header_signature() {
        let encode = |bytes: [u8; 32]| -> String {
            bytes.iter().map(|byte| format!("{byte:02x}")).collect()
        };
        let mut identity = ClymatteModelIdentity {
            schema_version: 1,
            model_id: "mediapipe-selfie-segmentation".to_string(),
            checkpoint_sha256: "a".repeat(64),
            runtime: "onnxruntime-cpu".to_string(),
            preprocessing: "rgb-0-1-nearest-v1-256".to_string(),
            post_process_version: "native-r8-v2-temporal-v3".to_string(),
            quality_profile: "balanced".to_string(),
        };
        let actual = model_identity_signature(&identity).unwrap();
        assert!(model_signature_matches(&actual, Some(&encode(actual))));
        for change in [
            ("checkpoint_sha256", "b".repeat(64)),
            ("runtime", "onnxruntime-coreml".to_string()),
            ("preprocessing", "rgb-0-1-letterbox-v2-256".to_string()),
        ] {
            match change.0 {
                "checkpoint_sha256" => identity.checkpoint_sha256 = change.1,
                "runtime" => identity.runtime = change.1,
                "preprocessing" => identity.preprocessing = change.1,
                _ => unreachable!(),
            }
            let stale = model_identity_signature(&identity).unwrap();
            assert!(!model_signature_matches(&actual, Some(&encode(stale))));
        }
    }
}
