use std::path::PathBuf;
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
        let len = bytes.len().min(32);
        out[..len].copy_from_slice(&bytes[..len]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::validate_cache_component;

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
}
