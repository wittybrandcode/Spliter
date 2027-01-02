use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tokio::io::AsyncWriteExt;
use url::Url;
use uuid::Uuid;

const GITHUB_OWNER: &str = "wittybrandcode";
const GITHUB_REPO: &str = "Spliter";
const APP_NAME: &str = "SPLITER";
const EXE_BINARY_NAME: &str = "spliter-studio";
const UPDATE_PROGRESS_EVENT: &str = "spliter://update-progress";
const MIN_INSTALLER_BYTES: u64 = 100 * 1024;
const MAX_REDIRECT_HOPS: usize = 8;
const MAX_PROJECT_BACKUPS: usize = 10;

const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "api.github.com",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

struct StagedUpdateState(Mutex<Option<PathBuf>>);
struct UpdateCancelState(Arc<AtomicBool>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BridgeConfig {
    bridge_host: String,
    bridge_port: u16,
    bridge_token: String,
    caspar_host: String,
    caspar_port: u16,
    caspar_channel: u8,
    maintenance_mode: bool,
    auto_start: bool,
}

impl Default for BridgeConfig {
    fn default() -> Self {
        Self {
            bridge_host: "127.0.0.1".to_string(),
            bridge_port: 8080,
            bridge_token: generate_bridge_token(),
            caspar_host: "127.0.0.1".to_string(),
            caspar_port: 5250,
            caspar_channel: 1,
            maintenance_mode: false,
            auto_start: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeRuntimeStatus {
    running: bool,
    pid: Option<u32>,
    bridge_url: String,
    bridge_token: String,
    caspar_host: String,
    caspar_port: u16,
    caspar_channel: u8,
    maintenance_mode: bool,
    restart_count: u32,
    last_error: Option<String>,
    air_log_dir: String,
    node_runtime: String,
}

struct BridgeProcessState {
    config: Mutex<BridgeConfig>,
    child: Mutex<Option<Child>>,
    restart_count: Mutex<u32>,
    last_error: Mutex<Option<String>>,
    air_log_dir: Mutex<PathBuf>,
    node_bundled: Mutex<bool>,
    shutting_down: Arc<AtomicBool>,
}

pub fn compute_watchdog_backoff_secs(consecutive_failures: u32) -> u64 {
    match consecutive_failures {
        0 => 1,
        1 => 2,
        2 => 4,
        3 => 8,
        _ => 15,
    }
}

fn generate_bridge_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn validate_bridge_config(cfg: &BridgeConfig) -> Result<(), String> {
    let host = cfg.bridge_host.trim();
    if host.is_empty() || host.len() > 128 || host.contains(char::is_whitespace) {
        return Err("Invalid bridge host".to_string());
    }
    let chost = cfg.caspar_host.trim();
    if chost.is_empty() || chost.len() > 128 || chost.contains(char::is_whitespace) {
        return Err("Invalid CasparCG host".to_string());
    }
    if cfg.bridge_port < 1024 {
        return Err("Bridge port must be >= 1024".to_string());
    }
    if cfg.caspar_port == 0 {
        return Err("CasparCG port must be > 0".to_string());
    }
    if cfg.caspar_channel == 0 || cfg.caspar_channel > 16 {
        return Err("CasparCG channel must be between 1 and 16".to_string());
    }
    Ok(())
}

fn resolve_app_data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join(format!("{}-Data", APP_NAME)))
}

pub fn pick_existing_path(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.exists()).cloned()
}

fn resolve_node_executable(app: &AppHandle) -> (PathBuf, bool) {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("runtime").join("node.exe"));
        candidates.push(res_dir.join("node.exe"));
        candidates.push(
            res_dir
                .join("_up_")
                .join("src-tauri")
                .join("runtime")
                .join("node.exe"),
        );
    }
    candidates.push(PathBuf::from("src-tauri").join("runtime").join("node.exe"));
    if let Some(found) = pick_existing_path(&candidates) {
        return (found, true);
    }
    (PathBuf::from("node"), false)
}

fn resolve_bridge_script_path(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("bridge.cjs"));
        candidates.push(res_dir.join("dist-server").join("bridge.cjs"));
        candidates.push(res_dir.join("_up_").join("dist-server").join("bridge.cjs"));
    }
    candidates.push(PathBuf::from("dist-server").join("bridge.cjs"));
    pick_existing_path(&candidates)
}

fn load_or_create_bridge_config(data_dir: &Path) -> BridgeConfig {
    let path = data_dir.join("bridge-config.json");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<BridgeConfig>(&raw) {
            if parsed.bridge_token.trim().is_empty() {
                parsed.bridge_token = generate_bridge_token();
            }
            if validate_bridge_config(&parsed).is_ok() {
                return parsed;
            }
        }
    }
    let cfg = BridgeConfig::default();
    let _ = std::fs::create_dir_all(data_dir);
    if let Ok(json) = serde_json::to_string_pretty(&cfg) {
        let _ = write_file_atomically(&path, json.as_bytes());
    }
    cfg
}

fn write_file_atomically(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directory: {}", e))?;
    }
    let tmp_name = format!(
        "{}.{}.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("spliter"),
        Uuid::new_v4().simple()
    );
    let tmp_path = target.with_file_name(tmp_name);
    {
        let mut f = std::fs::File::create(&tmp_path)
            .map_err(|e| format!("Failed creating temp file: {}", e))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed writing temp file: {}", e))?;
        f.sync_all()
            .map_err(|e| format!("Failed flushing temp file: {}", e))?;
    }
    if target.exists() {
        let _ = std::fs::remove_file(target);
    }
    std::fs::rename(&tmp_path, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        format!("Failed committing atomic write: {}", e)
    })
}

fn sanitize_backup_stem(raw: &str) -> String {
    let filtered: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = filtered.trim_matches('_');
    if trimmed.is_empty() {
        "show".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn rotate_project_backup(backup_dir: &Path, stem: &str, existing_file: &Path) {
    if !existing_file.exists() {
        return;
    }
    if std::fs::create_dir_all(backup_dir).is_err() {
        return;
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup_name = format!("{}-{}.spliter.bak", sanitize_backup_stem(stem), ts);
    let backup_path = backup_dir.join(backup_name);
    let _ = std::fs::copy(existing_file, &backup_path);

    if let Ok(read_dir) = std::fs::read_dir(backup_dir) {
        let mut backups: Vec<(String, PathBuf)> = read_dir
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().to_str()?.to_string();
                if name.ends_with(".spliter.bak") {
                    Some((name, e.path()))
                } else {
                    None
                }
            })
            .collect();
        backups.sort_by(|a, b| a.0.cmp(&b.0));
        while backups.len() > MAX_PROJECT_BACKUPS {
            let (_, old_path) = backups.remove(0);
            let _ = std::fs::remove_file(old_path);
        }
    }
}

fn stop_bridge_child(state: &BridgeProcessState) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn spawn_bridge_child(app: &AppHandle, state: &BridgeProcessState) -> Result<u32, String> {
    stop_bridge_child(state);
    let cfg = state
        .config
        .lock()
        .map_err(|_| "Bridge config lock poisoned".to_string())?
        .clone();
    let Some(script_path) = resolve_bridge_script_path(app) else {
        let msg = "Bundled bridge.cjs resource not found".to_string();
        if let Ok(mut err_g) = state.last_error.lock() {
            *err_g = Some(msg.clone());
        }
        return Err(msg);
    };

    let air_log_dir = state
        .air_log_dir
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| std::env::temp_dir().join("SPLITER-Logs"));
    let _ = std::fs::create_dir_all(&air_log_dir);

    let (node_bin, node_is_bundled) = resolve_node_executable(app);
    if let Ok(mut b) = state.node_bundled.lock() {
        *b = node_is_bundled;
    }

    let mut cmd = Command::new(&node_bin);
    cmd.arg(script_path)
        .env("BRIDGE_HOST", &cfg.bridge_host)
        .env("BRIDGE_PORT", cfg.bridge_port.to_string())
        .env("BRIDGE_API_TOKEN", &cfg.bridge_token)
        .env("BRIDGE_REQUIRE_TOKEN", "1")
        .env("BRIDGE_MAINTENANCE_MODE", if cfg.maintenance_mode { "1" } else { "0" })
        .env("CASPAR_HOST", &cfg.caspar_host)
        .env("CASPAR_PORT", cfg.caspar_port.to_string())
        .env("CASPAR_CHANNEL", cfg.caspar_channel.to_string())
        .env("OSC_ENABLED", "1")
        .env("OSC_PORT", "6250")
        .env("AIRLOG_DIR", air_log_dir.as_os_str())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.spawn() {
        Ok(child) => {
            let pid = child.id();
            if let Ok(mut guard) = state.child.lock() {
                *guard = Some(child);
            }
            if let Ok(mut err_g) = state.last_error.lock() {
                *err_g = None;
            }
            Ok(pid)
        }
        Err(e) => {
            let msg = format!("Failed to start managed bridge (ensure Node.js is installed): {}", e);
            if let Ok(mut err_g) = state.last_error.lock() {
                *err_g = Some(msg.clone());
            }
            Err(msg)
        }
    }
}

fn current_bridge_status(state: &BridgeProcessState) -> BridgeRuntimeStatus {
    let cfg = state.config.lock().map(|g| g.clone()).unwrap_or_default();
    let (running, pid) = state
        .child
        .lock()
        .map(|mut guard| {
            if let Some(child) = guard.as_mut() {
                match child.try_wait() {
                    Ok(None) => (true, Some(child.id())),
                    _ => {
                        *guard = None;
                        (false, None)
                    }
                }
            } else {
                (false, None)
            }
        })
        .unwrap_or((false, None));
    let restart_count = state.restart_count.lock().map(|g| *g).unwrap_or(0);
    let last_error = state.last_error.lock().ok().and_then(|g| g.clone());
    let air_log_dir = state
        .air_log_dir
        .lock()
        .map(|g| g.to_string_lossy().to_string())
        .unwrap_or_default();

    let node_runtime = if state.node_bundled.lock().map(|g| *g).unwrap_or(false) {
        "bundled".to_string()
    } else {
        "system".to_string()
    };

    BridgeRuntimeStatus {
        running,
        pid,
        bridge_url: format!("ws://{}:{}", cfg.bridge_host, cfg.bridge_port),
        bridge_token: cfg.bridge_token,
        caspar_host: cfg.caspar_host,
        caspar_port: cfg.caspar_port,
        caspar_channel: cfg.caspar_channel,
        maintenance_mode: cfg.maintenance_mode,
        restart_count,
        last_error,
        air_log_dir,
        node_runtime,
    }
}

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileResult {
    cancelled: bool,
    path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenFileResult {
    cancelled: bool,
    path: Option<String>,
    contents: Option<String>,
}

const MAX_PROJECT_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_DIAGNOSTICS_EXTRA_BYTES: usize = 2 * 1024 * 1024;

#[tauri::command]
fn get_bridge_status(state: State<'_, BridgeProcessState>) -> Result<BridgeRuntimeStatus, String> {
    Ok(current_bridge_status(&state))
}

#[tauri::command]
fn restart_bridge(
    app: AppHandle,
    state: State<'_, BridgeProcessState>,
) -> Result<BridgeRuntimeStatus, String> {
    if let Ok(mut count) = state.restart_count.lock() {
        *count = count.saturating_add(1);
    }
    let _ = spawn_bridge_child(&app, &state);
    Ok(current_bridge_status(&state))
}

#[tauri::command]
fn get_bridge_config(state: State<'_, BridgeProcessState>) -> Result<BridgeConfig, String> {
    let cfg = state
        .config
        .lock()
        .map_err(|_| "Bridge config lock poisoned".to_string())?
        .clone();
    Ok(cfg)
}

#[tauri::command]
fn save_bridge_config(
    app: AppHandle,
    state: State<'_, BridgeProcessState>,
    mut config: BridgeConfig,
    restart_now: Option<bool>,
) -> Result<BridgeRuntimeStatus, String> {
    config.bridge_host = config.bridge_host.trim().to_string();
    config.caspar_host = config.caspar_host.trim().to_string();
    if config.bridge_token.trim().is_empty() {
        config.bridge_token = generate_bridge_token();
    }
    validate_bridge_config(&config)?;

    let data_dir = resolve_app_data_dir(&app);
    let cfg_path = data_dir.join("bridge-config.json");
    let json = serde_json::to_string_pretty(&config)
        .map_err(|e| format!("Failed serializing bridge config: {}", e))?;
    write_file_atomically(&cfg_path, json.as_bytes())?;

    if let Ok(mut guard) = state.config.lock() {
        *guard = config;
    }

    if restart_now.unwrap_or(true) {
        if let Ok(mut count) = state.restart_count.lock() {
            *count = count.saturating_add(1);
        }
        let _ = spawn_bridge_child(&app, &state);
    }

    Ok(current_bridge_status(&state))
}

#[tauri::command]
async fn save_project_file(
    app: AppHandle,
    suggested_name: String,
    contents: String,
    path: Option<String>,
) -> Result<SaveFileResult, String> {
    if (contents.len() as u64) > MAX_PROJECT_FILE_BYTES {
        return Err("Project file exceeds maximum allowed size (10 MB)".to_string());
    }
    let parsed: serde_json::Value =
        serde_json::from_str(&contents).map_err(|_| "Invalid project JSON payload".to_string())?;
    let format_ok = parsed
        .get("format")
        .and_then(|v| v.as_str())
        .map(|f| f == "spliter-studio-project")
        .unwrap_or(false);
    if !format_ok {
        return Err("Invalid project file format marker".to_string());
    }

    let target_path: Option<PathBuf> = match path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(existing) => Some(PathBuf::from(existing)),
        None => {
            use tauri_plugin_dialog::DialogExt;
            let app_clone = app.clone();
            let clean_name = sanitize_backup_stem(
                suggested_name
                    .trim_end_matches(".spliter")
                    .trim_end_matches(".json"),
            );
            let default_file = format!("{}.spliter", clean_name);
            tauri::async_runtime::spawn_blocking(move || {
                app_clone
                    .dialog()
                    .file()
                    .set_file_name(default_file)
                    .add_filter("SPLITER Project", &["spliter"])
                    .blocking_save_file()
                    .and_then(|fp| fp.into_path().ok())
            })
            .await
            .map_err(|e| format!("Save dialog error: {}", e))?
        }
    };

    let Some(final_path) = target_path else {
        return Ok(SaveFileResult {
            cancelled: true,
            path: None,
        });
    };

    let data_dir = resolve_app_data_dir(&app);
    let backup_dir = data_dir.join("backups");
    let stem = final_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("show");
    rotate_project_backup(&backup_dir, stem, &final_path);
    write_file_atomically(&final_path, contents.as_bytes())?;

    Ok(SaveFileResult {
        cancelled: false,
        path: Some(final_path.to_string_lossy().to_string()),
    })
}

#[tauri::command]
async fn open_project_file(
    app: AppHandle,
    path: Option<String>,
) -> Result<OpenFileResult, String> {
    let target_path: Option<PathBuf> = match path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(existing) => Some(PathBuf::from(existing)),
        None => {
            use tauri_plugin_dialog::DialogExt;
            let app_clone = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                app_clone
                    .dialog()
                    .file()
                    .add_filter("SPLITER Project", &["spliter", "json"])
                    .blocking_pick_file()
                    .and_then(|fp| fp.into_path().ok())
            })
            .await
            .map_err(|e| format!("Open dialog error: {}", e))?
        }
    };

    let Some(selected) = target_path else {
        return Ok(OpenFileResult {
            cancelled: true,
            path: None,
            contents: None,
        });
    };

    let meta = std::fs::metadata(&selected)
        .map_err(|e| format!("Unable to read project file metadata: {}", e))?;
    if meta.len() > MAX_PROJECT_FILE_BYTES {
        return Err("Selected project file exceeds 10 MB limit".to_string());
    }
    let contents = std::fs::read_to_string(&selected)
        .map_err(|e| format!("Unable to read project file: {}", e))?;

    Ok(OpenFileResult {
        cancelled: false,
        path: Some(selected.to_string_lossy().to_string()),
        contents: Some(contents),
    })
}

fn read_recent_air_log_lines(log_dir: &Path, max_lines: usize) -> Vec<String> {
    let Ok(read_dir) = std::fs::read_dir(log_dir) else {
        return Vec::new();
    };
    let mut files: Vec<(String, PathBuf)> = read_dir
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_str()?.to_string();
            if name.starts_with("airlog-") && name.ends_with(".jsonl") {
                Some((name, e.path()))
            } else {
                None
            }
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let Some((_, latest)) = files.first() else {
        return Vec::new();
    };
    let Ok(text) = std::fs::read_to_string(latest) else {
        return Vec::new();
    };
    let lines: Vec<String> = text
        .lines()
        .rev()
        .take(max_lines)
        .map(|s| s.to_string())
        .collect();
    lines.into_iter().rev().collect()
}

#[tauri::command]
async fn export_diagnostics_bundle(
    app: AppHandle,
    state: State<'_, BridgeProcessState>,
    extra_json: Option<String>,
) -> Result<SaveFileResult, String> {
    let mut status = current_bridge_status(&state);
    // Redact raw bridge token from exported diagnostics bundles
    if !status.bridge_token.is_empty() {
        status.bridge_token = "***REDACTED***".to_string();
    }
    let log_dir = state
        .air_log_dir
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| resolve_app_data_dir(&app).join("logs"));
    let recent_logs = read_recent_air_log_lines(&log_dir, 200);
    let extra_value = extra_json
        .filter(|s| s.len() <= MAX_DIAGNOSTICS_EXTRA_BYTES)
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or(serde_json::Value::Null);

    let bundle = serde_json::json!({
        "app": APP_NAME,
        "version": env!("CARGO_PKG_VERSION"),
        "exportedAt": SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
        "bridgeStatus": status,
        "recentAirLog": recent_logs,
        "clientState": extra_value,
    });
    let serialized = serde_json::to_string_pretty(&bundle)
        .map_err(|e| format!("Failed serializing diagnostics bundle: {}", e))?;

    use tauri_plugin_dialog::DialogExt;
    let app_clone = app.clone();
    let target_path = tauri::async_runtime::spawn_blocking(move || {
        app_clone
            .dialog()
            .file()
            .set_file_name("spliter-diagnostics.json")
            .add_filter("Diagnostics JSON", &["json"])
            .blocking_save_file()
            .and_then(|fp| fp.into_path().ok())
    })
    .await
    .map_err(|e| format!("Save dialog error: {}", e))?;

    let Some(final_path) = target_path else {
        return Ok(SaveFileResult {
            cancelled: true,
            path: None,
        });
    };

    write_file_atomically(&final_path, serialized.as_bytes())?;
    Ok(SaveFileResult {
        cancelled: false,
        path: Some(final_path.to_string_lossy().to_string()),
    })
}

#[tauri::command]
fn close_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(state) = app.try_state::<BridgeProcessState>() {
        state.shutting_down.store(true, Ordering::SeqCst);
        stop_bridge_child(&state);
    }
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
    let app = tauri::Builder::default()
        .manage(StagedUpdateState(Mutex::new(None)))
        .manage(UpdateCancelState(Arc::new(AtomicBool::new(false))))
        .manage(BridgeProcessState {
            config: Mutex::new(BridgeConfig::default()),
            child: Mutex::new(None),
            restart_count: Mutex::new(0),
            last_error: Mutex::new(None),
            air_log_dir: Mutex::new(PathBuf::new()),
            node_bundled: Mutex::new(false),
            shutting_down: Arc::new(AtomicBool::new(false)),
        })
        .setup(|app| {
            let data_dir = resolve_app_data_dir(app.handle());
            let log_dir = data_dir.join("logs");
            let _ = std::fs::create_dir_all(&log_dir);
            let cfg = load_or_create_bridge_config(&data_dir);
            let auto_start = cfg.auto_start;
            let state = app.state::<BridgeProcessState>();
            if let Ok(mut g) = state.config.lock() {
                *g = cfg;
            }
            if let Ok(mut g) = state.air_log_dir.lock() {
                *g = log_dir;
            }
            if auto_start {
                let _ = spawn_bridge_child(app.handle(), &state);
            }
            let shutdown_flag = Arc::clone(&state.shutting_down);
            let watchdog_handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut consecutive_failures: u32 = 0;
                let mut healthy_since = Instant::now();
                loop {
                    for _ in 0..3 {
                        if shutdown_flag.load(Ordering::SeqCst) {
                            return;
                        }
                        std::thread::sleep(Duration::from_secs(1));
                    }
                    if shutdown_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    let Some(state) = watchdog_handle.try_state::<BridgeProcessState>() else {
                        return;
                    };
                    let auto_start = state
                        .config
                        .lock()
                        .map(|g| g.auto_start)
                        .unwrap_or(false);
                    if !auto_start {
                        continue;
                    }
                    let needs_restart = state
                        .child
                        .lock()
                        .map(|mut guard| {
                            if let Some(child) = guard.as_mut() {
                                match child.try_wait() {
                                    Ok(None) => false,
                                    Ok(Some(status)) => {
                                        *guard = None;
                                        if let Ok(mut err_g) = state.last_error.lock() {
                                            *err_g = Some(format!(
                                                "Bridge exited unexpectedly ({}), restarting",
                                                status
                                            ));
                                        }
                                        true
                                    }
                                    Err(_) => {
                                        *guard = None;
                                        true
                                    }
                                }
                            } else {
                                true
                            }
                        })
                        .unwrap_or(false);
                    if !needs_restart {
                        if healthy_since.elapsed() >= Duration::from_secs(30) {
                            consecutive_failures = 0;
                        }
                        continue;
                    }
                    let delay = compute_watchdog_backoff_secs(consecutive_failures);
                    for _ in 0..delay {
                        if shutdown_flag.load(Ordering::SeqCst) {
                            return;
                        }
                        std::thread::sleep(Duration::from_secs(1));
                    }
                    if shutdown_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    if let Ok(mut count_g) = state.restart_count.lock() {
                        *count_g = count_g.saturating_add(1);
                    }
                    match spawn_bridge_child(&watchdog_handle, &state) {
                        Ok(_) => {
                            healthy_since = Instant::now();
                            consecutive_failures = consecutive_failures.saturating_add(1);
                        }
                        Err(_) => {
                            consecutive_failures = consecutive_failures.saturating_add(1);
                        }
                    }
                }
            });
            Ok(())
        })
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
            get_bridge_status,
            restart_bridge,
            get_bridge_config,
            save_bridge_config,
            save_project_file,
            open_project_file,
            export_diagnostics_bundle,
            close_main_window
        ])
        .build(tauri::generate_context!())
        .expect("error while building SPLITER Broadcast Studio");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<BridgeProcessState>() {
                state.shutting_down.store(true, Ordering::SeqCst);
                stop_bridge_child(&state);
            }
        }
    });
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
        assert!(is_allowed_update_url("https://api.github.com/repos/wittybrandcode/Spliter/releases/latest"));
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

    #[test]
    fn validate_bridge_config_checks_ports_and_channels() {
        let ok = BridgeConfig::default();
        assert!(validate_bridge_config(&ok).is_ok());

        let mut bad_port = ok.clone();
        bad_port.bridge_port = 80;
        assert!(validate_bridge_config(&bad_port).is_err());

        let mut bad_channel = ok.clone();
        bad_channel.caspar_channel = 0;
        assert!(validate_bridge_config(&bad_channel).is_err());

        bad_channel.caspar_channel = 17;
        assert!(validate_bridge_config(&bad_channel).is_err());

        let mut bad_host = ok;
        bad_host.bridge_host = "bad host".to_string();
        assert!(validate_bridge_config(&bad_host).is_err());
    }

    #[test]
    fn sanitize_backup_stem_strips_invalid_chars() {
        assert_eq!(sanitize_backup_stem("Evening News / 2027"), "Evening_News___2027");
        assert_eq!(sanitize_backup_stem("../secret"), "secret");
        assert_eq!(sanitize_backup_stem("///"), "show");
    }

    #[test]
    fn atomic_write_and_backup_rotation_keeps_limit() {
        let root = std::env::temp_dir().join(format!("spliter-test-{}", Uuid::new_v4().simple()));
        let backup_dir = root.join("backups");
        let file_path = root.join("demo.spliter");
        std::fs::create_dir_all(&backup_dir).expect("create temp dirs");

        write_file_atomically(&file_path, br#"{"format":"spliter-studio-project","v":1}"#)
            .expect("atomic write");
        assert!(file_path.exists());

        for idx in 0..(MAX_PROJECT_BACKUPS + 4) {
            let seeded = backup_dir.join(format!("demo-{:04}.spliter.bak", idx));
            std::fs::write(&seeded, b"{}").expect("seed backup");
        }
        rotate_project_backup(&backup_dir, "demo", &file_path);

        let count = std::fs::read_dir(&backup_dir)
            .expect("read backup dir")
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".spliter.bak"))
            .count();
        assert!(count <= MAX_PROJECT_BACKUPS);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn watchdog_backoff_is_bounded() {
        assert_eq!(compute_watchdog_backoff_secs(0), 1);
        assert_eq!(compute_watchdog_backoff_secs(1), 2);
        assert_eq!(compute_watchdog_backoff_secs(2), 4);
        assert_eq!(compute_watchdog_backoff_secs(3), 8);
        assert_eq!(compute_watchdog_backoff_secs(4), 15);
        assert_eq!(compute_watchdog_backoff_secs(50), 15);
    }

    #[test]
    fn node_candidate_picker_prefers_bundled_first() {
        let root = std::env::temp_dir().join(format!("spliter-node-{}", Uuid::new_v4().simple()));
        let first = root.join("missing.exe");
        let second = root.join("bundled-node.exe");
        let third = root.join("fallback-node.exe");
        std::fs::create_dir_all(&root).expect("create temp dir");
        std::fs::write(&second, b"stub").expect("write second");
        std::fs::write(&third, b"stub").expect("write third");

        let picked = pick_existing_path(&[first, second.clone(), third]);
        assert_eq!(picked, Some(second));

        let none = pick_existing_path(&[root.join("nope.exe")]);
        assert_eq!(none, None);

        let _ = std::fs::remove_dir_all(&root);
    }
}
