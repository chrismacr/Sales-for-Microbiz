use futures_util::StreamExt;
use regex::Regex;
use reqwest::header::{ACCEPT, CONTENT_LENGTH, LOCATION, USER_AGENT};
use reqwest::redirect::Policy;
use serde::Serialize;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use url::Url;

const MAX_INSTALLER_BYTES: u64 = 500 * 1024 * 1024; // 500 MB safety cap
const TRUSTED_RELEASE_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppInfo {
    pub version: String,
    pub default_github_repo: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubReleaseAssetInfo {
    pub name: String,
    pub size: u64,
    pub download_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubUpdateCheckResult {
    pub repo: String,
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub tag_name: String,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: String,
    pub release_url: String,
    pub installer_asset: Option<GithubReleaseAssetInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInstallResult {
    pub launched: bool,
    pub file_path: String,
}

fn is_valid_repo_slug(slug: &str) -> bool {
    static REPO_RE: OnceLock<Regex> = OnceLock::new();
    let re = REPO_RE.get_or_init(|| Regex::new(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$").unwrap());
    re.is_match(slug)
}

fn clean_repo_slug(raw: &str) -> String {
    let stripped = raw
        .trim()
        .trim_start_matches("https://github.com/")
        .trim_start_matches("http://github.com/")
        .trim_start_matches("https://www.github.com/")
        .trim_end_matches(".git")
        .trim_matches('/');

    let parts: Vec<&str> = stripped.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 {
        format!("{}/{}", parts[0], parts[1])
    } else {
        stripped.to_string()
    }
}

fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let mut nums = cleaned
        .split(['.', '-', '+'])
        .take(3)
        .map(|s| s.parse::<u64>().unwrap_or(0));
    (
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
    )
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn assert_trusted_github_url(raw_url: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw_url.trim()).map_err(|_| "Invalid update download link.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Update downloads must use HTTPS.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Update download links cannot contain embedded credentials.".to_string());
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .ok_or_else(|| "Invalid update download host.".to_string())?;
    if !TRUSTED_RELEASE_HOSTS.contains(&host.as_str()) {
        return Err("Update download link is not from a trusted GitHub Releases host.".to_string());
    }
    Ok(parsed)
}

#[tauri::command]
pub fn get_app_info(app: AppHandle) -> DesktopAppInfo {
    let default_repo = option_env!("APP_GITHUB_REPO")
        .or(option_env!("GITHUB_REPOSITORY"))
        .map(|s| s.trim())
        .filter(|s| is_valid_repo_slug(s))
        .unwrap_or("")
        .to_string();

    DesktopAppInfo {
        version: app.package_info().version.to_string(),
        default_github_repo: default_repo,
        platform: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub async fn check_github_update(
    app: AppHandle,
    repo_slug: String,
) -> Result<GithubUpdateCheckResult, String> {
    let clean_repo = clean_repo_slug(&repo_slug);
    if !is_valid_repo_slug(&clean_repo) {
        return Err("Enter a valid GitHub repository in owner/repo format.".to_string());
    }

    let current_version = app.package_info().version.to_string();
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let api_url = format!("https://api.github.com/repos/{clean_repo}/releases/latest");
    let res = client
        .get(&api_url)
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, format!("Sales-for-Microbiz/{current_version}"))
        .send()
        .await
        .map_err(|_| "Could not reach GitHub to check for updates.".to_string())?;

    if res.status().as_u16() == 404 {
        return Err(format!("No published GitHub Releases found for {clean_repo}."));
    }
    if res.status().as_u16() == 403 {
        return Err("GitHub API rate limit reached. Please try again in a few minutes.".to_string());
    }
    if !res.status().is_success() {
        return Err(format!(
            "GitHub returned HTTP {} while checking for updates.",
            res.status()
        ));
    }

    let release: serde_json::Value = res
        .json()
        .await
        .map_err(|_| "Could not parse GitHub release metadata.".to_string())?;

    let tag_name = release
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let latest_version = {
        let stripped = tag_name.trim_start_matches(['v', 'V']);
        if stripped.is_empty() {
            current_version.clone()
        } else {
            stripped.to_string()
        }
    };

    let release_name = release
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| {
            if tag_name.is_empty() {
                format!("v{latest_version}")
            } else {
                tag_name.clone()
            }
        });

    let release_notes = release
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let published_at = release
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let release_url = release
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|u| Url::parse(u).map(|p| p.scheme() == "https").unwrap_or(false))
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("https://github.com/{clean_repo}/releases"));

    let installer_asset = release
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| {
            assets.iter().find_map(|a| {
                let name = a.get("name").and_then(|v| v.as_str())?;
                if !name.to_ascii_lowercase().ends_with(".exe") {
                    return None;
                }
                let download_url = a.get("browser_download_url").and_then(|v| v.as_str())?;
                if assert_trusted_github_url(download_url).is_err() {
                    return None;
                }
                Some(GithubReleaseAssetInfo {
                    name: name.to_string(),
                    size: a.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
                    download_url: download_url.to_string(),
                })
            })
        });

    Ok(GithubUpdateCheckResult {
        repo: clean_repo,
        update_available: is_newer_version(&latest_version, &current_version),
        current_version,
        latest_version: latest_version.clone(),
        tag_name: if tag_name.is_empty() {
            format!("v{latest_version}")
        } else {
            tag_name
        },
        release_name,
        release_notes,
        published_at,
        release_url,
        installer_asset,
    })
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    file_name: String,
) -> Result<DownloadInstallResult, String> {
    let mut current_url = assert_trusted_github_url(&download_url)?;

    let raw_base = Path::new(file_name.trim())
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Sales-for-Microbiz-Setup.exe");

    let sanitized: String = raw_base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();

    let trimmed_sanitized = sanitized.trim_start_matches('.');
    let base_clean = if trimmed_sanitized.is_empty() {
        "Sales-for-Microbiz-Setup.exe"
    } else {
        trimmed_sanitized
    };

    let safe_name = if base_clean.to_ascii_lowercase().ends_with(".exe") {
        base_clean.to_string()
    } else {
        format!("{base_clean}.exe")
    };

    let updates_dir = std::env::temp_dir().join("sales-for-microbiz-updates");
    tokio::fs::create_dir_all(&updates_dir)
        .await
        .map_err(|e| format!("Could not prepare temporary updates folder: {e}"))?;
    let dest_path = updates_dir.join(&safe_name);
    if !dest_path.starts_with(&updates_dir) {
        return Err("Invalid installer destination path.".to_string());
    }

    let client = reqwest::Client::builder()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed to initialize download client: {e}"))?;

    let version = app.package_info().version.to_string();
    let mut response_opt = None;

    for _ in 0..6 {
        let res = client
            .get(current_url.clone())
            .header(USER_AGENT, format!("Sales-for-Microbiz/{version}"))
            .header(ACCEPT, "application/octet-stream")
            .send()
            .await
            .map_err(|_| "Failed to connect to GitHub to download the installer.".to_string())?;

        if res.status().is_redirection() {
            let loc = res
                .headers()
                .get(LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "GitHub download redirect was missing a destination.".to_string())?;
            let next_url = current_url
                .join(loc)
                .map_err(|_| "Invalid GitHub redirect URL.".to_string())?;
            current_url = assert_trusted_github_url(next_url.as_str())?;
            continue;
        }

        if !res.status().is_success() {
            return Err(format!(
                "Failed to download update installer (HTTP {}).",
                res.status()
            ));
        }

        response_opt = Some(res);
        break;
    }

    let response = response_opt
        .ok_or_else(|| "GitHub redirected too many times while downloading installer.".to_string())?;

    let total_bytes = response
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);

    if total_bytes > MAX_INSTALLER_BYTES {
        return Err("Installer file exceeds the maximum allowed size.".to_string());
    }

    let _ = app.emit(
        "desktop:update-progress",
        UpdateDownloadProgress {
            phase: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
        },
    );

    let mut file = tokio::fs::File::create(&dest_path)
        .await
        .map_err(|e| format!("Could not create installer file: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut stream = response.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&dest_path).await;
                return Err(format!("Download interrupted: {e}"));
            }
        };

        downloaded += chunk.len() as u64;
        if downloaded > MAX_INSTALLER_BYTES {
            drop(file);
            let _ = tokio::fs::remove_file(&dest_path).await;
            return Err("Installer download exceeded maximum allowed size.".to_string());
        }

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&dest_path).await;
            return Err(format!("Failed writing installer file: {e}"));
        }

        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            let percent = if total_bytes > 0 {
                ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
            } else {
                0
            };
            let _ = app.emit(
                "desktop:update-progress",
                UpdateDownloadProgress {
                    phase: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                },
            );
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed finalizing installer file: {e}"))?;
    drop(file);

    if downloaded == 0 {
        let _ = tokio::fs::remove_file(&dest_path).await;
        return Err("Downloaded installer file was empty.".to_string());
    }

    let _ = app.emit(
        "desktop:update-progress",
        UpdateDownloadProgress {
            phase: "launching".to_string(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 100,
        },
    );

    open::that_detached(&dest_path)
        .map_err(|e| format!("Downloaded installer, but Windows could not open it: {e}"))?;

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(900)).await;
        app_handle.exit(0);
    });

    Ok(DownloadInstallResult {
        launched: true,
        file_path: dest_path.to_string_lossy().into_owned(),
    })
}
