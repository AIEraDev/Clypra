use super::models::AudioClipExportRequest;
use std::path::{Path, PathBuf};

const MAX_VOLUME: f64 = 3.0;

fn format_seconds(value: f64) -> String {
    format!("{value:.6}")
}

fn atempo_chain(speed: f64) -> Vec<String> {
    let mut remaining = speed;
    let mut filters = Vec::new();
    while remaining > 2.0 {
        filters.push("atempo=2.0".to_string());
        remaining /= 2.0;
    }
    while remaining < 0.5 {
        filters.push("atempo=0.5".to_string());
        remaining /= 0.5;
    }
    if (remaining - 1.0).abs() > f64::EPSILON {
        filters.push(format!("atempo={remaining:.6}"));
    }
    filters
}

fn output_extension(path: &Path) -> Result<String, String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| "Audio export requires an .m4a or .wav extension".to_string())?;
    match extension.as_str() {
        "m4a" | "wav" => Ok(extension),
        _ => Err("Audio export supports only M4A or WAV output".to_string()),
    }
}

fn validate_request(request: &AudioClipExportRequest) -> Result<String, String> {
    if request.source_path.trim().is_empty() {
        return Err("Audio source path is required".to_string());
    }
    if request.output_path.trim().is_empty() {
        return Err("Audio output path is required".to_string());
    }
    if !request.trim_start_seconds.is_finite() || request.trim_start_seconds < 0.0 {
        return Err("Audio trim start must be a finite non-negative value".to_string());
    }
    if !request.source_duration_seconds.is_finite() || request.source_duration_seconds <= 0.0 {
        return Err("Audio source duration must be positive".to_string());
    }
    if !request.speed.is_finite() || request.speed <= 0.0 {
        return Err("Audio speed must be positive".to_string());
    }
    if !request.volume.is_finite() || request.volume < 0.0 || request.volume > MAX_VOLUME {
        return Err(format!("Audio volume must be between 0 and {MAX_VOLUME}"));
    }
    if let Some(gain) = request.loudness_gain_db {
        if !gain.is_finite() || !(-24.0..=24.0).contains(&gain) {
            return Err("Loudness gain must be between -24 and 24 dB".to_string());
        }
    }
    if let Some(peak) = request.true_peak_dbtp {
        if !peak.is_finite() || !(-20.0..=0.0).contains(&peak) {
            return Err("True peak limit must be between -20 and 0 dBTP".to_string());
        }
    }
    if Path::new(&request.source_path) == Path::new(&request.output_path) {
        return Err("Audio source and output paths must be different".to_string());
    }
    output_extension(Path::new(&request.output_path))
}

pub(crate) fn build_audio_export_args(
    request: &AudioClipExportRequest,
) -> Result<Vec<String>, String> {
    let extension = validate_request(request)?;
    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-y".to_string(),
        "-ss".to_string(),
        format_seconds(request.trim_start_seconds),
        "-t".to_string(),
        format_seconds(request.source_duration_seconds),
        "-i".to_string(),
        request.source_path.clone(),
        "-map".to_string(),
        format!("0:{}", request.source_stream_index),
        "-vn".to_string(),
    ];

    let mut filters = atempo_chain(request.speed);
    if (request.volume - 1.0).abs() > f64::EPSILON {
        filters.push(format!("volume={:.6}", request.volume));
    }
    if let Some(gain_db) = request.loudness_gain_db {
        if gain_db.abs() > f64::EPSILON {
            filters.push(format!("volume={:.6}dB", gain_db));
        }
    }
    if let Some(true_peak_dbtp) = request.true_peak_dbtp {
        let limit = 10_f64.powf(true_peak_dbtp / 20.0);
        filters.push(format!(
            "alimiter=limit={limit:.6}:attack=5:release=50:level=0"
        ));
    }
    if !filters.is_empty() {
        args.extend(["-af".to_string(), filters.join(",")]);
    }

    if extension == "m4a" {
        args.extend([
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "256k".to_string(),
            "-movflags".to_string(),
            "+faststart".to_string(),
        ]);
    } else {
        args.extend(["-c:a".to_string(), "pcm_s16le".to_string()]);
    }
    args.push(request.output_path.clone());
    Ok(args)
}

fn temporary_output_path(output_path: &Path) -> Result<PathBuf, String> {
    let parent = output_path
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .ok_or_else(|| "Audio output path has no parent directory".to_string())?;
    let stem = output_path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("audio-export");
    let extension = output_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("m4a");
    Ok(parent.join(format!(
        ".{stem}.clypra-{}.partial.{extension}",
        uuid::Uuid::new_v4()
    )))
}

/// Render a trimmed, speed-adjusted, volume-adjusted audio clip atomically.
#[tauri::command]
pub async fn export_audio_clip(request: AudioClipExportRequest) -> Result<String, String> {
    validate_request(&request)?;
    let output_path = PathBuf::from(&request.output_path);
    let temporary_path = temporary_output_path(&output_path)?;
    let mut ffmpeg_request = request.clone();
    ffmpeg_request.output_path = temporary_path.to_string_lossy().to_string();
    let args = build_audio_export_args(&ffmpeg_request)?;

    let result = async {
        let status = crate::commands::binary_resolver::create_async_command("ffmpeg")
            .args(args)
            .status()
            .await
            .map_err(|error| format!("Failed to start FFmpeg audio export: {error}"))?;
        if !status.success() {
            return Err("FFmpeg audio export failed".to_string());
        }
        tokio::fs::rename(&temporary_path, &output_path)
            .await
            .map_err(|error| format!("Failed to finalize audio export: {error}"))?;
        Ok(output_path.to_string_lossy().to_string())
    }
    .await;

    if result.is_err() {
        let _ = tokio::fs::remove_file(&temporary_path).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::build_audio_export_args;
    use crate::commands::audio_extraction::models::AudioClipExportRequest;

    fn request() -> AudioClipExportRequest {
        AudioClipExportRequest {
            source_path: "/media/source.mp4".to_string(),
            source_stream_index: 2,
            output_path: "/exports/clip.m4a".to_string(),
            trim_start_seconds: 4.25,
            source_duration_seconds: 8.5,
            speed: 3.0,
            volume: 0.75,
            loudness_gain_db: None,
            true_peak_dbtp: None,
        }
    }

    #[test]
    fn builds_trim_speed_volume_and_stream_mapping_args() {
        let args = build_audio_export_args(&request()).expect("valid request");
        assert!(args.windows(2).any(|pair| pair == ["-ss", "4.250000"]));
        assert!(args.windows(2).any(|pair| pair == ["-t", "8.500000"]));
        assert!(args.windows(2).any(|pair| pair == ["-map", "0:2"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-af", "atempo=2.0,atempo=1.500000,volume=0.750000"]));
        assert!(args.windows(2).any(|pair| pair == ["-c:a", "aac"]));

        // -ss and -t must precede -i so FFmpeg trims input source_duration_seconds
        // before atempo scales the output duration by 1/speed.
        let ss_pos = args.iter().position(|a| a == "-ss").unwrap();
        let t_pos = args.iter().position(|a| a == "-t").unwrap();
        let i_pos = args.iter().position(|a| a == "-i").unwrap();
        assert!(
            ss_pos < i_pos && t_pos < i_pos,
            "expected -ss and -t before -i, got {args:?}"
        );
    }

    #[test]
    fn rejects_unsupported_extension_and_invalid_volume() {
        let mut invalid_extension = request();
        invalid_extension.output_path = "/exports/clip.mp3".to_string();
        assert!(build_audio_export_args(&invalid_extension).is_err());

        let mut invalid_volume = request();
        invalid_volume.volume = 3.1;
        assert!(build_audio_export_args(&invalid_volume).is_err());
    }
}
