//! Release 6: Local-only Anthropic API key storage in the OS keychain.
//! Never synced to clypra-api or project files.

#[cfg(target_os = "macos")]
use crate::process_util::hidden_command;

#[cfg(not(target_os = "macos"))]
fn local_app_data_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
            if !dir.is_empty() {
                return Some(std::path::PathBuf::from(dir));
            }
        }
        if let Some(dir) = std::env::var_os("APPDATA") {
            if !dir.is_empty() {
                return Some(std::path::PathBuf::from(dir));
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(dir) = std::env::var_os("XDG_DATA_HOME") {
            if !dir.is_empty() {
                return Some(std::path::PathBuf::from(dir));
            }
        }
        std::env::var_os("HOME").and_then(|home| {
            if home.is_empty() {
                None
            } else {
                Some(std::path::PathBuf::from(home).join(".local").join("share"))
            }
        })
    }
}

#[cfg(target_os = "macos")]
const SERVICE_NAME: &str = "com.clypra.anthropic";
#[cfg(target_os = "macos")]
const ACCOUNT_NAME: &str = "api_key";

#[tauri::command]
pub fn set_anthropic_api_key(api_key: String) -> Result<(), String> {
    let trimmed = api_key.trim();
    if !trimmed.starts_with("sk-ant-") || trimmed.len() < 24 {
        return Err("Invalid Anthropic API key format (must start with 'sk-ant-')".into());
    }

    #[cfg(target_os = "macos")]
    {
        let status = hidden_command("security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                SERVICE_NAME,
                "-a",
                ACCOUNT_NAME,
                "-w",
                trimmed,
            ])
            .status()
            .map_err(|e| format!("Failed to invoke macOS Keychain: {}", e))?;
        if !status.success() {
            return Err("macOS Keychain rejected saving the API key".into());
        }
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        let dir = local_app_data_dir()
            .ok_or_else(|| "Could not resolve local app data directory".to_string())?
            .join("clypra");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(".anthropic_key");
        std::fs::write(&path, trimmed).map_err(|e| e.to_string())?;
        Ok(())
    }
}

#[tauri::command]
pub fn get_anthropic_api_key() -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        let output = hidden_command("security")
            .args([
                "find-generic-password",
                "-s",
                SERVICE_NAME,
                "-a",
                ACCOUNT_NAME,
                "-w",
            ])
            .output()
            .map_err(|e| format!("Failed to query macOS Keychain: {}", e))?;
        if !output.status.success() {
            return Ok(None);
        }
        let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Ok(if val.is_empty() { None } else { Some(val) })
    }

    #[cfg(not(target_os = "macos"))]
    {
        let Some(dir) = local_app_data_dir() else {
            return Ok(None);
        };
        let path = dir.join("clypra").join(".anthropic_key");
        match std::fs::read_to_string(path) {
            Ok(s) => {
                let trimmed = s.trim().to_string();
                Ok(if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed)
                })
            }
            Err(_) => Ok(None),
        }
    }
}

#[tauri::command]
pub fn delete_anthropic_api_key() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = hidden_command("security")
            .args([
                "delete-generic-password",
                "-s",
                SERVICE_NAME,
                "-a",
                ACCOUNT_NAME,
            ])
            .status();
        Ok(())
    }

    #[cfg(not(target_os = "macos"))]
    {
        if let Some(dir) = local_app_data_dir() {
            let _ = std::fs::remove_file(dir.join("clypra").join(".anthropic_key"));
        }
        Ok(())
    }
}
