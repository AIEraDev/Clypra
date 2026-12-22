use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoudnessRequest {
    pub source_path: String,
    pub source_stream_index: u32,
    pub trim_start_seconds: f64,
    pub duration_seconds: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioLoudnessResult {
    pub integrated_lufs: f64,
    pub true_peak_dbtp: f64,
}

fn validate_request(request: &AudioLoudnessRequest) -> Result<(), String> {
    if request.source_path.trim().is_empty() {
        return Err("Audio source path is required".to_string());
    }
    if !request.trim_start_seconds.is_finite() || request.trim_start_seconds < 0.0 {
        return Err("Audio trim start must be finite and non-negative".to_string());
    }
    if !request.duration_seconds.is_finite() || request.duration_seconds <= 0.0 {
        return Err("Audio duration must be positive".to_string());
    }
    Ok(())
}

fn parse_loudnorm_output(stderr: &[u8]) -> Result<AudioLoudnessResult, String> {
    let text = String::from_utf8_lossy(stderr);
    let start = text
        .rfind('{')
        .ok_or_else(|| "FFmpeg loudness analysis did not return JSON".to_string())?;
    let end = text[start..]
        .find('}')
        .map(|offset| start + offset + 1)
        .ok_or_else(|| "FFmpeg loudness analysis returned incomplete JSON".to_string())?;
    let value: serde_json::Value = serde_json::from_str(&text[start..end])
        .map_err(|error| format!("Invalid FFmpeg loudness JSON: {error}"))?;
    let integrated_lufs = value
        .get("input_i")
        .and_then(serde_json::Value::as_str)
        .and_then(|value| value.parse::<f64>().ok())
        .ok_or_else(|| "FFmpeg loudness JSON is missing input_i".to_string())?;
    let true_peak_dbtp = value
        .get("input_tp")
        .and_then(serde_json::Value::as_str)
        .and_then(|value| value.parse::<f64>().ok())
        .ok_or_else(|| "FFmpeg loudness JSON is missing input_tp".to_string())?;
    if !integrated_lufs.is_finite() || !true_peak_dbtp.is_finite() {
        return Err("FFmpeg loudness JSON contains non-finite measurements".to_string());
    }
    Ok(AudioLoudnessResult {
        integrated_lufs,
        true_peak_dbtp,
    })
}

#[tauri::command]
pub async fn measure_audio_loudness(
    request: AudioLoudnessRequest,
) -> Result<AudioLoudnessResult, String> {
    validate_request(&request)?;
    let output = crate::commands::binary_resolver::create_async_command("ffmpeg")
        .args([
            "-hide_banner",
            "-i",
            request.source_path.as_str(),
            "-ss",
            &format!("{:.6}", request.trim_start_seconds),
            "-t",
            &format!("{:.6}", request.duration_seconds),
            "-map",
            &format!("0:{}", request.source_stream_index),
            "-vn",
            "-af",
            "loudnorm=I=-14:TP=-1:LRA=11:print_format=json",
            "-f",
            "null",
            "-",
        ])
        .output()
        .await
        .map_err(|error| format!("Failed to start FFmpeg loudness analysis: {error}"))?;
    parse_loudnorm_output(&output.stderr)
}

#[cfg(test)]
mod tests {
    use super::{parse_loudnorm_output, AudioLoudnessRequest};

    #[test]
    fn parses_ffmpeg_loudnorm_measurements() {
        let result = parse_loudnorm_output(
            br#"noise
{
  "input_i" : "-19.40",
  "input_tp" : "-0.72"
}
"#,
        )
        .expect("valid loudnorm output");
        assert_eq!(result.integrated_lufs, -19.4);
        assert_eq!(result.true_peak_dbtp, -0.72);
    }

    #[test]
    fn rejects_invalid_analysis_output() {
        assert!(parse_loudnorm_output(b"no json").is_err());
        let invalid = AudioLoudnessRequest {
            source_path: String::new(),
            source_stream_index: 0,
            trim_start_seconds: 0.0,
            duration_seconds: 1.0,
        };
        assert!(super::validate_request(&invalid).is_err());
    }
}
