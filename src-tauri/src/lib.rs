mod github_updates;
mod image_search;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Utc};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDbfFileInfo {
    pub name: String,
    pub size: u64,
    pub modified_time: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFolderScanResult {
    pub folder_path: String,
    pub folder_name: String,
    pub dbf_files: Vec<LocalDbfFileInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopDbfPayloadB64 {
    pub name: String,
    pub size: u64,
    pub modified_time: String,
    pub bytes_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopDbfReadResult {
    pub folder_path: String,
    pub folder_name: String,
    pub product: Option<DesktopDbfPayloadB64>,
    pub invoice: Option<DesktopDbfPayloadB64>,
    pub po_hi: Option<DesktopDbfPayloadB64>,
}

struct DbfEntry {
    name: String,
    full_path: PathBuf,
    size: u64,
    modified_time: String,
    mtime_ms: u128,
}

fn format_system_time_iso(st: SystemTime) -> String {
    let dt: DateTime<Utc> = st.into();
    dt.to_rfc3339()
}

fn list_dbf_entries(folder_path: &str) -> Result<(PathBuf, String, Vec<DbfEntry>), String> {
    let trimmed = folder_path.trim();
    if trimmed.is_empty() {
        return Err("Folder path is empty.".to_string());
    }

    let resolved_dir = fs::canonicalize(Path::new(trimmed))
        .map_err(|_| format!("Folder not found: {trimmed}"))?;
    if !resolved_dir.is_dir() {
        return Err(format!("Path is not a directory: {trimmed}"));
    }

    let folder_name = resolved_dir
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| resolved_dir.to_string_lossy().into_owned());

    let read_dir = fs::read_dir(&resolved_dir)
        .map_err(|e| format!("Could not read folder contents: {e}"))?;

    let mut dbfs = Vec::new();
    for entry_res in read_dir {
        let Ok(entry) = entry_res else { continue };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.to_ascii_lowercase().ends_with(".dbf") {
            continue;
        }
        let full_path = entry.path();
        if !full_path.starts_with(&resolved_dir) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let modified = meta.modified().unwrap_or(UNIX_EPOCH);
        let mtime_ms = modified
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);

        dbfs.push(DbfEntry {
            name,
            full_path,
            size: meta.len(),
            modified_time: format_system_time_iso(modified),
            mtime_ms,
        });
    }

    // Sort newest first so duplicate matches prefer the latest file
    dbfs.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));

    // Strip Windows extended-length \\?\ prefix for clean display in UI
    let display_path_str = resolved_dir.to_string_lossy();
    let clean_path = PathBuf::from(display_path_str.strip_prefix(r"\\?\").unwrap_or(&display_path_str));

    Ok((clean_path, folder_name, dbfs))
}

fn match_dbf<'a>(
    dbfs: &'a [DbfEntry],
    exact_names: &[&str],
    partial_fallback: Option<&str>,
) -> Option<&'a DbfEntry> {
    for exact in exact_names {
        if let Some(hit) = dbfs.iter().find(|f| f.name.eq_ignore_ascii_case(exact)) {
            return Some(hit);
        }
    }
    if let Some(part) = partial_fallback {
        let lower_part = part.to_ascii_lowercase();
        return dbfs
            .iter()
            .find(|f| f.name.to_ascii_lowercase().contains(&lower_part));
    }
    None
}

fn read_dbf_entry(entry: Option<&DbfEntry>) -> Result<Option<DesktopDbfPayloadB64>, String> {
    let Some(e) = entry else {
        return Ok(None);
    };
    let bytes =
        fs::read(&e.full_path).map_err(|err| format!("Failed to read {}: {err}", e.name))?;
    Ok(Some(DesktopDbfPayloadB64 {
        name: e.name.clone(),
        size: e.size,
        modified_time: e.modified_time.clone(),
        bytes_base64: STANDARD.encode(&bytes),
    }))
}

#[tauri::command]
async fn pick_folder() -> Result<Option<LocalFolderScanResult>, String> {
    let picked = rfd::AsyncFileDialog::new()
        .set_title("Select Microbiz DBF Folder")
        .pick_folder()
        .await;

    let Some(handle) = picked else {
        return Ok(None);
    };
    let path_str = handle.path().to_string_lossy().into_owned();
    let (resolved_dir, folder_name, dbfs) = list_dbf_entries(&path_str)?;

    Ok(Some(LocalFolderScanResult {
        folder_path: resolved_dir.to_string_lossy().into_owned(),
        folder_name,
        dbf_files: dbfs
            .into_iter()
            .map(|d| LocalDbfFileInfo {
                name: d.name,
                size: d.size,
                modified_time: d.modified_time,
            })
            .collect(),
    }))
}

#[tauri::command]
async fn scan_folder(folder_path: String) -> Result<LocalFolderScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (resolved_dir, folder_name, dbfs) = list_dbf_entries(&folder_path)?;
        Ok(LocalFolderScanResult {
            folder_path: resolved_dir.to_string_lossy().into_owned(),
            folder_name,
            dbf_files: dbfs
                .into_iter()
                .map(|d| LocalDbfFileInfo {
                    name: d.name,
                    size: d.size,
                    modified_time: d.modified_time,
                })
                .collect(),
        })
    })
    .await
    .map_err(|e| format!("Folder scan failed: {e}"))?
}

#[tauri::command]
async fn read_dbf_files(folder_path: String) -> Result<DesktopDbfReadResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (resolved_dir, folder_name, dbfs) = list_dbf_entries(&folder_path)?;
        let product_entry = match_dbf(&dbfs, &["product.dbf", "products.dbf"], Some("product"));
        let invoice_entry = match_dbf(&dbfs, &["invoice.dbf", "invoices.dbf"], Some("invoice"));
        let po_hi_entry = match_dbf(&dbfs, &["po_hi.dbf", "pohi.dbf", "po-hi.dbf"], Some("po_hi"))
            .or_else(|| match_dbf(&dbfs, &[], Some("pohi")));

        Ok(DesktopDbfReadResult {
            folder_path: resolved_dir.to_string_lossy().into_owned(),
            folder_name,
            product: read_dbf_entry(product_entry)?,
            invoice: read_dbf_entry(invoice_entry)?,
            po_hi: read_dbf_entry(po_hi_entry)?,
        })
    })
    .await
    .map_err(|e| format!("DBF read failed: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            scan_folder,
            read_dbf_files,
            image_search::search_product_images,
            image_search::fetch_product_image,
            github_updates::get_app_info,
            github_updates::check_github_update,
            github_updates::download_and_install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sales for Microbiz desktop application");
}
