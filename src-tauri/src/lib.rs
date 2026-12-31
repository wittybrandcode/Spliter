use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWriteExt;
use url::Url;

const GITHUB_OWNER: &str = "wittybrandcode";
const GITHUB_REPO: &str = "SPLITER";
const APP_NAME: &str = "SPLITER";
const EXE_BINARY_NAME: &str = "spliter-studio";
const UPDATE_PROGRESS_EVENT: &str = "spliter://update-progress";
const MIN_INSTALLER_BYTES: u64 = 100 * 1024;
const MAX_REDIRECT_HOPS: usize = 8;

const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "api.github.com",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

struct StagedUpdateState(Mutex<Option<PathBuf>>);
struct UpdateCancelState(Arc<AtomicBool>);

#[derive(Debug, Clone, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    #[serde(default)]
    digest: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheckPayload {
    version: String,
    current_version: String,
    pub_date: Option<String>,
    notes: String,
    channel: String,
    download_size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressPayload {
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    percent: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<String>,
}

fn parse_semver(raw: &str) -> Option<ParsedSemver> {
    let trimmed = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let without_build = trimmed.split('+').next()?;
    let mut parts = without_build.splitn(2, '-');
    let core = parts.next()?;
    let pre = parts.next();

    let mut nums = core.split('.');
    let major = nums.next()?.parse::<u64>().ok()?;
    let minor = nums.next()?.parse::<u64>().ok()?;
    let patch = nums.next()?.parse::<u64>().ok()?;
    if nums.next().is_some() {
        return None;
    }

    let prerelease = pre
        .map(|p| {
            p.split('.')
                .filter(|seg| !seg.is_empty())
                .map(|seg| seg.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    Some(ParsedSemver {
        major,
        minor,
        patch,
        prerelease,
    })
}

fn compare_prerelease_segment(a: &str, b: &str) -> std::cmp::Ordering {
    match (a.parse::<u64>(), b.parse::<u64>()) {
        (Ok(na), Ok(nb)) => na.cmp(&nb),
        (Ok(_), Err(_)) => std::cmp::Ordering::Less,
        (Err(_), Ok(_)) => std::cmp::Ordering::Greater,
        (Err(_), Err(_)) => a.cmp(b),
    }
}

/// Returns Ordering::Greater if `candidate` is newer than `current`.
pub fn compare_semver(candidate: &str, current: &str) -> Option<std::cmp::Ordering> {
    let a = parse_semver(candidate)?;
    let b = parse_semver(current)?;

    let core_ord = a
        .major
        .cmp(&b.major)
        .then(a.minor.cmp(&b.minor))
        .then(a.patch.cmp(&b.patch));
    if core_ord != std::cmp::Ordering::Equal {
        return Some(core_ord);
    }

    match (a.prerelease.is_empty(), b.prerelease.is_empty()) {
        (true, true) => Some(std::cmp::Ordering::Equal),
        (true, false) => Some(std::cmp::Ordering::Greater),
        (false, true) => Some(std::cmp::Ordering::Less),
        (false, false) => {
            let max_len = a.prerelease.len().max(b.prerelease.len());
            for i in 0..max_len {
                match (a.prerelease.get(i), b.prerelease.get(i)) {
                    (Some(sa), Some(sb)) => {
                        let ord = compare_prerelease_segment(sa, sb);
                        if ord != std::cmp::Ordering::Equal {
                            return Some(ord);
                        }
                    }
                    (Some(_), None) => return Some(std::cmp::Ordering::Greater),
                    (None, Some(_)) => return Some(std::cmp::Ordering::Less),
                    (None, None) => break,
                }
            }
            Some(std::cmp::Ordering::Equal)
        }
    }
}

pub fn is_allowed_update_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    if let Some(port) = parsed.port() {
        if port != 443 {
            return false;
        }
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    ALLOWED_UPDATE_HOSTS.iter().any(|allowed| *allowed == lower)
}

pub fn sanitize_version_for_filename(raw: &str) -> String {
    let cleaned = raw
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .replace("..", "");
    let filtered: String = cleaned
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = filtered.trim_matches(|c| c == '.' || c == '_');
    if trimmed.is_empty() {
        "unknown".to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn is_valid_windows_pe_header(bytes: &[u8]) -> bool {
    if bytes.len() < 64 {
        return false;
    }
    if bytes[0] != b'M' || bytes[1] != b'Z' {
        return false;
    }
    let offset_bytes = [bytes[60], bytes[61], bytes[62], bytes[63]];
    let pe_offset = u32::from_le_bytes(offset_bytes) as usize;
    let Some(pe_end) = pe_offset.checked_add(4) else {
        return false;
    };
    if pe_end > bytes.len() {
        return false;
    }
    &bytes[pe_offset..pe_end] == b"PE\0\0"
}

fn parse_github_digest_sha256(digest: &str) -> Option<String> {
    let trimmed = digest.trim();
    let hex = trimmed
        .strip_prefix("sha256:")
        .or_else(|| trimmed.strip_prefix("SHA256:"))?;
    if hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(hex.to_ascii_lowercase())
    } else {
        None
    }
}

fn parse_checksum_file_for_asset(content: &str, asset_name: &str) -> Option<String> {
    let target_lower = asset_name.to_ascii_lowercase();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        // Single-hash file format: `<64-hex>`
        if trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(trimmed.to_ascii_lowercase());
        }
        // Standard SHA256SUMS format: `<64-hex>  <filename>` or `<64-hex> *<filename>`
        let mut parts = trimmed.split_whitespace();
        if let Some(hash) = parts.next() {
            if hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
                if let Some(file_part) = parts.next() {
                    let clean_name = file_part.trim_start_matches('*').to_ascii_lowercase();
                    if clean_name == target_lower || clean_name.ends_with(&format!("/{}", target_lower)) {
                        return Some(hash.to_ascii_lowercase());
                    }
                }
            }
        }
    }
    None
}

fn select_installer_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    let exes: Vec<&GithubAsset> = assets
        .iter()
        .filter(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
        .collect();
    if exes.is_empty() {
        return None;
    }
    exes.iter()
        .copied()
        .find(|a| {
            let n = a.name.to_ascii_lowercase();
            n.contains("setup") && n.contains("x64")
        })
        .or_else(|| {
            exes.iter()
                .copied()
                .find(|a| a.name.to_ascii_lowercase().contains("setup"))
        })
        .or_else(|| exes.first().copied())
}

fn select_checksum_asset<'a>(assets: &'a [GithubAsset], installer_name: &str) -> Option<&'a GithubAsset> {
    let exact = format!("{}.sha256", installer_name).to_ascii_lowercase();
    assets
        .iter()
        .find(|a| a.name.to_ascii_lowercase() == exact)
        .or_else(|| {
            assets.iter().find(|a| {
                let n = a.name.to_ascii_lowercase();
                n == "sha256sums.txt" || n == "checksums.txt" || n.ends_with(".sha256")
            })
        })
}

fn build_secure_client() -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECT_HOPS {
            return attempt.error("Too many redirects while downloading update");
        }
        if !is_allowed_update_url(attempt.url().as_str()) {
            return attempt.error("Blocked redirect to untrusted host or non-HTTPS URL");
        }
        attempt.follow()
    });

    reqwest::Client::builder()
        .user_agent(format!("{}-Desktop-Updater", APP_NAME))
        .redirect(policy)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to initialize secure HTTP client: {}", e))
}

async fn fetch_candidate_release(
    client: &reqwest::Client,
    channel: &str,
) -> Result<Option<GithubRelease>, String> {
    let is_beta = channel.eq_ignore_ascii_case("beta");

    if !is_beta {
        let latest_url = format!(
            "https://api.github.com/repos/{}/{}/releases/latest",
            GITHUB_OWNER, GITHUB_REPO
        );
        let resp = client
            .get(&latest_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|e| format!("Network error checking latest release: {}", e))?;

        if resp.status().is_success() {
            let release: GithubRelease = resp
                .json()
                .await
                .map_err(|e| format!("Invalid GitHub release payload: {}", e))?;
            if !release.draft && !release.prerelease {
                return Ok(Some(release));
            }
        }
    }

    let list_url = format!(
        "https://api.github.com/repos/{}/{}/releases?per_page=15",
        GITHUB_OWNER, GITHUB_REPO
    );
    let resp = client
        .get(&list_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Network error listing releases: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API HTTP status {}", resp.status().as_u16()));
    }

    let releases: Vec<GithubRelease> = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub releases list: {}", e))?;

    Ok(releases
        .into_iter()
        .find(|r| !r.draft && (is_beta || !r.prerelease)))
}

fn hex_encode_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{:02x}", b);
    }
    out
}

fn cleanup_file_quietly(path: &Path) {
    let _ = std::fs::remove_file(path);
}

#[tauri::command]
async fn check_update(
    app: AppHandle,
    channel: String,
) -> Result<Option<UpdateCheckPayload>, String> {
    let current_version = app.package_info().version.to_string();
    let client = build_secure_client()?;
    let Some(release) = fetch_candidate_release(&client, &channel).await? else {
        return Ok(None);
    };

    let candidate_version = release.tag_name.trim_start_matches('v').trim_start_matches('V').to_string();
    let Some(ordering) = compare_semver(&candidate_version, &current_version) else {
        return Ok(None);
    };
    if ordering != std::cmp::Ordering::Greater {
        return Ok(None);
    }

    let Some(installer) = select_installer_asset(&release.assets) else {
        return Ok(None);
    };

    Ok(Some(UpdateCheckPayload {
        version: candidate_version,
        current_version,
        pub_date: release.published_at,
        notes: release.body.unwrap_or_default(),
        channel,
        download_size_bytes: Some(installer.size),
    }))
}

#[tauri::command]
fn cancel_update_download(
    cancel_state: State<'_, UpdateCancelState>,
    staged: State<'_, StagedUpdateState>,
) -> Result<(), String> {
    cancel_state.0.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = staged.0.lock() {
        if let Some(path) = guard.take() {
            cleanup_file_quietly(&path);
        }
    }
    Ok(())
}

#[tauri::command]
async fn install_update(
    app: AppHandle,
    channel: String,
    staged: State<'_, StagedUpdateState>,
    cancel_state: State<'_, UpdateCancelState>,
) -> Result<(), String> {
    cancel_state.0.store(false, Ordering::SeqCst);
    let current_version = app.package_info().version.to_string();
    let client = build_secure_client()?;

    let release = fetch_candidate_release(&client, &channel)
        .await?
        .ok_or_else(|| "No compatible release found".to_string())?;

    let candidate_version = release
        .tag_name
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();
    if compare_semver(&candidate_version, &current_version) != Some(std::cmp::Ordering::Greater) {
        return Err("Current version is already up to date".to_string());
    }

    let installer = select_installer_asset(&release.assets)
        .ok_or_else(|| "Release is missing a Windows .exe installer asset".to_string())?
        .clone();

    if !is_allowed_update_url(&installer.browser_download_url) {
        return Err("Blocked untrusted download URL (allowlist check failed)".to_string());
    }

    if cancel_state.0.load(Ordering::SeqCst) {
        return Err("UPDATE_CANCELLED".to_string());
    }

    // Resolve expected SHA-256 from asset.digest or fallback companion checksum file
    let mut expected_sha256 = installer
        .digest
        .as_deref()
        .and_then(parse_github_digest_sha256);

    if expected_sha256.is_none() {
        if let Some(checksum_asset) = select_checksum_asset(&release.assets, &installer.name) {
            if is_allowed_update_url(&checksum_asset.browser_download_url) {
                if let Ok(resp) = client.get(&checksum_asset.browser_download_url).send().await {
                    if resp.status().is_success() {
                        if let Ok(text) = resp.text().await {
                            expected_sha256 = parse_checksum_file_for_asset(&text, &installer.name);
                        }
                    }
                }
            }
        }
    }

    let resp = client
        .get(&installer.browser_download_url)
        .send()
        .await
        .map_err(|e| format!("Network error downloading installer: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP status {} while downloading update", resp.status().as_u16()));
    }

    let content_length = resp.content_length();
    let safe_version = sanitize_version_for_filename(&candidate_version);
    let temp_dir = std::env::temp_dir().join(format!("{}-Update", APP_NAME));
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temporary update directory: {}", e))?;
    let target_path = temp_dir.join(format!("{}-Setup-{}.exe", APP_NAME, safe_version));
    cleanup_file_quietly(&target_path);

    let mut file = tokio::fs::File::create(&target_path)
        .await
        .map_err(|e| format!("Failed to create staged installer file: {}", e))?;

    let mut stream = resp.bytes_stream();
    let mut hasher = Sha256::new();
    let mut header_buf: Vec<u8> = Vec::with_capacity(4096);
    let mut downloaded_bytes: u64 = 0;
    let mut last_percent: Option<u8> = None;
    let mut last_chunk_emit: u64 = 0;

    while let Some(chunk_res) = stream.next().await {
        if cancel_state.0.load(Ordering::SeqCst) {
            drop(file);
            cleanup_file_quietly(&target_path);
            return Err("UPDATE_CANCELLED".to_string());
        }

        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                cleanup_file_quietly(&target_path);
                return Err(format!("Network stream interrupted: {}", e));
            }
        };

        if header_buf.len() < 4096 {
            let take = (4096 - header_buf.len()).min(chunk.len());
            header_buf.extend_from_slice(&chunk[..take]);
        }

        hasher.update(&chunk);
        downloaded_bytes = downloaded_bytes.saturating_add(chunk.len() as u64);

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            cleanup_file_quietly(&target_path);
            return Err(format!("Failed writing update chunk: {}", e));
        }

        if let Some(total) = content_length.filter(|t| *t > 0) {
            let pct = ((downloaded_bytes.saturating_mul(100)) / total).min(100) as u8;
            if last_percent != Some(pct) {
                last_percent = Some(pct);
                let _ = app.emit(
                    UPDATE_PROGRESS_EVENT,
                    UpdateProgressPayload {
                        downloaded_bytes,
                        total_bytes: Some(total),
                        percent: Some(pct),
                    },
                );
            }
        } else if downloaded_bytes.saturating_sub(last_chunk_emit) >= 128 * 1024 {
            last_chunk_emit = downloaded_bytes;
            let _ = app.emit(
                UPDATE_PROGRESS_EVENT,
                UpdateProgressPayload {
                    downloaded_bytes,
                    total_bytes: None,
                    percent: None,
                },
            );
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        cleanup_file_quietly(&target_path);
        return Err(format!("Failed flushing installer file: {}", e));
    }
    drop(file);

    if cancel_state.0.load(Ordering::SeqCst) {
        cleanup_file_quietly(&target_path);
        return Err("UPDATE_CANCELLED".to_string());
    }

    // 1. Minimum file size check
    if downloaded_bytes < MIN_INSTALLER_BYTES {
        cleanup_file_quietly(&target_path);
        return Err("Downloaded installer is too small (integrity check failed)".to_string());
    }

    // 2. Exact Content-Length check
    if let Some(expected_len) = content_length {
        if downloaded_bytes != expected_len {
            cleanup_file_quietly(&target_path);
            return Err("Incomplete download: byte count mismatch".to_string());
        }
    }

    // 3. Windows PE header check (MZ + PE\0\0 with overflow-safe checked_add)
    if !is_valid_windows_pe_header(&header_buf) {
        cleanup_file_quietly(&target_path);
        return Err("Invalid PE executable header (integrity check failed)".to_string());
    }

    // 4. SHA-256 verification when digest or checksum asset is available
    let actual_sha256 = hex_encode_lower(&hasher.finalize());
    if let Some(expected) = expected_sha256 {
        if actual_sha256 != expected {
            cleanup_file_quietly(&target_path);
            return Err(format!(
                "SHA-256 digest mismatch (expected {}, got {})",
                expected, actual_sha256
            ));
        }
    }

    if let Ok(mut guard) = staged.0.lock() {
        *guard = Some(target_path);
    }

    Ok(())
}

#[tauri::command]
async fn apply_staged_update_and_relaunch(
    app: AppHandle,
    staged: State<'_, StagedUpdateState>,
) -> Result<(), String> {
    let setup_path = staged
        .0
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
        .ok_or_else(|| "No staged update installer ready".to_string())?;

    if !setup_path.exists() {
        return Err("Staged installer file no longer exists".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let current_pid = std::process::id().to_string();
        let current_exe = std::env::current_exe()
            .unwrap_or_else(|_| PathBuf::from(format!("{}.exe", EXE_BINARY_NAME)));
        let fallback_exe = std::env::var("LOCALAPPDATA")
            .map(|dir| PathBuf::from(dir).join(APP_NAME).join(format!("{}.exe", EXE_BINARY_NAME)))
            .unwrap_or_else(|_| current_exe.clone());

        let ps_script = r#"
$pidToWait = [int]$env:UPD_PID
$setupPath = $env:UPD_SETUP
$exePath = $env:UPD_EXE
$fallbackExe = $env:UPD_FALLBACK
$deadline = (Get-Date).AddSeconds(15)
while ((Get-Process -Id $pidToWait -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) {
  Start-Sleep -Milliseconds 200
}
Start-Process -FilePath $setupPath -ArgumentList '/S' -Wait
if (Test-Path $exePath) {
  Start-Process -FilePath $exePath
} elseif (Test-Path $fallbackExe) {
  Start-Process -FilePath $fallbackExe
}
Remove-Item -Path $setupPath -Force -ErrorAction SilentlyContinue
"#;

        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps_script])
            .env("UPD_PID", current_pid)
            .env("UPD_SETUP", setup_path.as_os_str())
            .env("UPD_EXE", current_exe.as_os_str())
            .env("UPD_FALLBACK", fallback_exe.as_os_str())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed launching silent update installer: {}", e))?;

        tokio::time::sleep(Duration::from_millis(180)).await;
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, setup_path, EXE_BINARY_NAME);
        Err("Silent NSIS self-update handoff is supported on Windows builds only".to_string())
    }
}

#[tauri::command]
fn close_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        if window.destroy().is_ok() {
            return Ok(());
        }
    }
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(StagedUpdateState(Mutex::new(None)))
        .manage(UpdateCancelState(Arc::new(AtomicBool::new(false))))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            check_update,
            cancel_update_download,
            install_update,
            apply_staged_update_and_relaunch,
            close_main_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running SPLITER Broadcast Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cmp::Ordering;

    #[test]
    fn semver_comparison_handles_prefixes_and_prereleases() {
        assert_eq!(compare_semver("v1.2.0", "1.1.9"), Some(Ordering::Greater));
        assert_eq!(compare_semver("1.0.0", "1.0.0-beta.1"), Some(Ordering::Greater));
        assert_eq!(compare_semver("1.0.0-beta.2", "1.0.0-beta.1"), Some(Ordering::Greater));
        assert_eq!(compare_semver("1.0.0", "v1.0.0"), Some(Ordering::Equal));
        assert_eq!(compare_semver("0.9.9", "1.0.0"), Some(Ordering::Less));
        assert_eq!(compare_semver("invalid", "1.0.0"), None);
    }

    #[test]
    fn update_url_allowlist_blocks_insecure_and_foreign_hosts() {
        assert!(is_allowed_update_url("https://api.github.com/repos/wittybrandcode/SPLITER/releases/latest"));
        assert!(is_allowed_update_url("https://objects.githubusercontent.com/some/asset.exe"));
        assert!(is_allowed_update_url("https://release-assets.githubusercontent.com/asset.exe"));
        assert!(!is_allowed_update_url("http://github.com/asset.exe"));
        assert!(!is_allowed_update_url("https://evil.example.com/asset.exe"));
        assert!(!is_allowed_update_url("https://github.com:8443/asset.exe"));
    }

    #[test]
    fn filename_version_sanitizer_blocks_traversal() {
        assert_eq!(sanitize_version_for_filename("v1.2.3"), "1.2.3");
        assert_eq!(sanitize_version_for_filename("../../evil/1.0"), "evil_1.0");
        assert_eq!(sanitize_version_for_filename("1.2.0-beta.1"), "1.2.0-beta.1");
        assert_eq!(sanitize_version_for_filename("..."), "unknown");
    }

    #[test]
    fn sha256_digest_and_checksum_file_parsers_work() {
        let hash = "a".repeat(64);
        assert_eq!(
            parse_github_digest_sha256(&format!("sha256:{}", hash)),
            Some(hash.clone())
        );
        assert_eq!(parse_github_digest_sha256("sha256:short"), None);

        let sums = format!(
            "# comment\n{}  SPLITER_1.2.0_x64-setup.exe\n",
            "b".repeat(64)
        );
        assert_eq!(
            parse_checksum_file_for_asset(&sums, "SPLITER_1.2.0_x64-setup.exe"),
            Some("b".repeat(64))
        );
        assert_eq!(
            parse_checksum_file_for_asset(&sums, "OTHER.exe"),
            None
        );
    }

    #[test]
    fn windows_pe_header_validator_checks_mz_and_pe_magic() {
        let mut valid = vec![0u8; 128];
        valid[0] = b'M';
        valid[1] = b'Z';
        valid[60..64].copy_from_slice(&64u32.to_le_bytes());
        valid[64..68].copy_from_slice(b"PE\0\0");
        assert!(is_valid_windows_pe_header(&valid));

        let html = b"<!DOCTYPE html><html><body>Error 404</body></html>";
        assert!(!is_valid_windows_pe_header(html));

        let mut overflow = vec![0u8; 128];
        overflow[0] = b'M';
        overflow[1] = b'Z';
        overflow[60..64].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(!is_valid_windows_pe_header(&overflow));
    }
}
