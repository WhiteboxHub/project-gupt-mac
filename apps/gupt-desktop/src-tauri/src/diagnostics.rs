use base64::{engine::general_purpose, Engine as _};
use lazy_static::lazy_static;
use std::{fs, path::PathBuf, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};

lazy_static! {
    static ref DIAG_LOG_MTX: Mutex<()> = Mutex::new(());
}

#[tauri::command]
pub fn save_error_report(
    role: String,
    context: String,
    message: String,
    screenshot_data_url: Option<String>,
) -> Result<String, String> {
    let report_dir = gupt_report_dir()?;
    fs::create_dir_all(&report_dir).map_err(|err| err.to_string())?;

    let timestamp = unix_millis();
    let safe_context = sanitize_filename(&context);
    let base_name = format!("{timestamp}-{}-{safe_context}", sanitize_filename(&role));
    let log_path = report_dir.join(format!("{base_name}.log"));
    let screenshot_path = report_dir.join(format!("{base_name}.png"));

    let mut body = String::new();
    body.push_str("Gupt error report\n");
    body.push_str(&format!("timestamp_ms: {timestamp}\n"));
    body.push_str(&format!("role: {role}\n"));
    body.push_str(&format!("context: {context}\n"));
    body.push_str("message:\n");
    body.push_str(&message);
    body.push('\n');

    if let Some(data_url) = screenshot_data_url {
        if let Some(png) = decode_png_data_url(&data_url)? {
            fs::write(&screenshot_path, png).map_err(|err| err.to_string())?;
            body.push_str(&format!("screenshot: {}\n", screenshot_path.display()));
        }
    }

    fs::write(&log_path, body).map_err(|err| err.to_string())?;
    Ok(log_path.display().to_string())
}

#[tauri::command]
pub fn append_diag_logs(entries: Vec<String>) -> Result<(), String> {
    if entries.is_empty() {
        return Ok(());
    }
    for line in &entries {
        println!("{line}");
    }
    if let Ok(log_dir) = gupt_log_dir() {
        let _guard = DIAG_LOG_MTX.lock();
        let _ = fs::create_dir_all(&log_dir);
        let log_path = log_dir.join("session.log");
        if let Ok(meta) = fs::metadata(&log_path) {
            if meta.len() >= 2 * 1024 * 1024 {
                let bak_path = log_dir.join("session.log.1");
                let _ = fs::rename(&log_path, bak_path);
            }
        }
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&log_path) {
            use std::io::Write;
            for line in &entries {
                let _ = writeln!(file, "{line}");
            }
        }
    }
    Ok(())
}

pub(crate) fn gupt_log_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("LOCALAPPDATA") {
            return Ok(PathBuf::from(appdata).join("Gupt"));
        }
    }

    if let Some(home) = std::env::var_os("HOME") {
        return Ok(PathBuf::from(home).join("Library").join("Logs").join("Gupt"));
    }

    std::env::current_dir()
        .map(|path| path.join("gupt-logs"))
        .map_err(|err| err.to_string())
}

fn gupt_report_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            return Ok(PathBuf::from(appdata).join("Gupt").join("reports"));
        }
    }

    if let Some(home) = std::env::var_os("HOME") {
        return Ok(PathBuf::from(home)
            .join("Library")
            .join("Logs")
            .join("Gupt")
            .join("reports"));
    }

    std::env::current_dir()
        .map(|path| path.join("gupt-reports"))
        .map_err(|err| err.to_string())
}

fn unix_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

fn sanitize_filename(value: &str) -> String {
    let sanitized: String = value
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect();

    sanitized.trim_matches('-').chars().take(48).collect()
}

fn decode_png_data_url(data_url: &str) -> Result<Option<Vec<u8>>, String> {
    let Some(payload) = data_url.strip_prefix("data:image/png;base64,") else {
        return Ok(None);
    };
    general_purpose::STANDARD
        .decode(payload)
        .map(Some)
        .map_err(|err| err.to_string())
}

