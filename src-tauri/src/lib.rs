mod github_updates;
mod image_search;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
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
    pub eod: Option<DesktopDbfPayloadB64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrevDbfSyncHint {
    pub name: String,
    pub size: u64,
    pub modified_time: String,
    pub header_length: Option<u16>,
    pub record_length: Option<u16>,
    pub raw_record_count: Option<u64>,
    pub first_record_fingerprint: Option<String>,
    pub last_record_fingerprint: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncrementalDbfReadHints {
    #[serde(default)]
    pub force_full: bool,
    pub product: Option<PrevDbfSyncHint>,
    pub invoice: Option<PrevDbfSyncHint>,
    pub po_hi: Option<PrevDbfSyncHint>,
    #[serde(default)]
    pub eod: Option<PrevDbfSyncHint>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopIncrementalDbfPayload {
    pub mode: String, // "unchanged" | "incremental" | "full"
    pub name: String,
    pub size: u64,
    pub modified_time: String,
    pub bytes_base64: Option<String>,
    pub header_bytes_base64: Option<String>,
    pub tail_bytes_base64: Option<String>,
    pub start_record_index: Option<u64>,
    pub first_record_fingerprint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopIncrementalDbfReadResult {
    pub folder_path: String,
    pub folder_name: String,
    pub product: Option<DesktopIncrementalDbfPayload>,
    pub invoice: Option<DesktopIncrementalDbfPayload>,
    pub po_hi: Option<DesktopIncrementalDbfPayload>,
    pub eod: Option<DesktopIncrementalDbfPayload>,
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

fn try_read_dbf_tail(
    e: &DbfEntry,
    hint: &PrevDbfSyncHint,
) -> Option<DesktopIncrementalDbfPayload> {
    let prev_hdr_len = hint.header_length?;
    let prev_rec_len = hint.record_length?;
    let prev_raw_count = hint.raw_record_count?;
    let prev_first_fp = hint.first_record_fingerprint.as_ref()?;
    let prev_last_fp = hint.last_record_fingerprint.as_ref()?;

    if prev_hdr_len < 33
        || prev_rec_len < 2
        || prev_raw_count < 1
        || prev_first_fp.is_empty()
        || prev_last_fp.is_empty()
    {
        return None;
    }

    let mut file = File::open(&e.full_path).ok()?;
    let mut hdr32 = [0u8; 32];
    file.read_exact(&mut hdr32).ok()?;

    let record_count = u32::from_le_bytes([hdr32[4], hdr32[5], hdr32[6], hdr32[7]]) as u64;
    let header_length = u16::from_le_bytes([hdr32[8], hdr32[9]]);
    let record_length = u16::from_le_bytes([hdr32[10], hdr32[11]]);

    if header_length != prev_hdr_len || record_length != prev_rec_len {
        return None;
    }

    let hdr_u64 = header_length as u64;
    let rec_u64 = record_length as u64;
    if hdr_u64 > e.size {
        return None;
    }

    let max_records_available = (e.size - hdr_u64) / rec_u64;
    let safe_record_count = record_count.min(max_records_available);
    if safe_record_count < prev_raw_count {
        return None;
    }

    let rec_len_usize = record_length as usize;
    let mut rec_buf = vec![0u8; rec_len_usize];

    // Verify record #0 fingerprint
    file.seek(SeekFrom::Start(hdr_u64)).ok()?;
    file.read_exact(&mut rec_buf).ok()?;
    if STANDARD.encode(&rec_buf) != *prev_first_fp {
        return None;
    }

    // Verify previous last record fingerprint
    let prev_last_offset = hdr_u64.checked_add((prev_raw_count - 1).checked_mul(rec_u64)?)?;
    file.seek(SeekFrom::Start(prev_last_offset)).ok()?;
    file.read_exact(&mut rec_buf).ok()?;
    if STANDARD.encode(&rec_buf) != *prev_last_fp {
        return None;
    }

    if safe_record_count == prev_raw_count {
        return Some(DesktopIncrementalDbfPayload {
            mode: "unchanged".to_string(),
            name: e.name.clone(),
            size: e.size,
            modified_time: e.modified_time.clone(),
            bytes_base64: None,
            header_bytes_base64: None,
            tail_bytes_base64: None,
            start_record_index: None,
            first_record_fingerprint: None,
        });
    }

    let new_records = safe_record_count - prev_raw_count;
    let tail_byte_len_u64 = new_records.checked_mul(rec_u64)?;
    let tail_byte_len = usize::try_from(tail_byte_len_u64).ok()?;
    let tail_offset = hdr_u64.checked_add(prev_raw_count.checked_mul(rec_u64)?)?;

    // Read only DBF header + newly appended tail records
    let mut header_bytes = vec![0u8; header_length as usize];
    file.seek(SeekFrom::Start(0)).ok()?;
    file.read_exact(&mut header_bytes).ok()?;

    let mut tail_bytes = vec![0u8; tail_byte_len];
    file.seek(SeekFrom::Start(tail_offset)).ok()?;
    file.read_exact(&mut tail_bytes).ok()?;

    Some(DesktopIncrementalDbfPayload {
        mode: "incremental".to_string(),
        name: e.name.clone(),
        size: e.size,
        modified_time: e.modified_time.clone(),
        bytes_base64: None,
        header_bytes_base64: Some(STANDARD.encode(&header_bytes)),
        tail_bytes_base64: Some(STANDARD.encode(&tail_bytes)),
        start_record_index: Some(prev_raw_count),
        first_record_fingerprint: Some(prev_first_fp.clone()),
    })
}

fn read_dbf_entry_incremental(
    entry: Option<&DbfEntry>,
    hint: Option<&PrevDbfSyncHint>,
    allow_tail: bool,
    force_full: bool,
) -> Result<Option<DesktopIncrementalDbfPayload>, String> {
    let Some(e) = entry else {
        return Ok(None);
    };

    if !force_full {
        if let Some(h) = hint {
            if h.name.eq_ignore_ascii_case(&e.name) {
                if h.size == e.size && h.modified_time == e.modified_time {
                    return Ok(Some(DesktopIncrementalDbfPayload {
                        mode: "unchanged".to_string(),
                        name: e.name.clone(),
                        size: e.size,
                        modified_time: e.modified_time.clone(),
                        bytes_base64: None,
                        header_bytes_base64: None,
                        tail_bytes_base64: None,
                        start_record_index: None,
                        first_record_fingerprint: None,
                    }));
                }

                if allow_tail {
                    if let Some(tail_payload) = try_read_dbf_tail(e, h) {
                        return Ok(Some(tail_payload));
                    }
                }
            }
        }
    }

    let bytes =
        fs::read(&e.full_path).map_err(|err| format!("Failed to read {}: {err}", e.name))?;
    Ok(Some(DesktopIncrementalDbfPayload {
        mode: "full".to_string(),
        name: e.name.clone(),
        size: e.size,
        modified_time: e.modified_time.clone(),
        bytes_base64: Some(STANDARD.encode(&bytes)),
        header_bytes_base64: None,
        tail_bytes_base64: None,
        start_record_index: None,
        first_record_fingerprint: None,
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
        let eod_entry = match_dbf(&dbfs, &["eod.dbf", "eod_hi.dbf", "closeout.dbf"], None);

        Ok(DesktopDbfReadResult {
            folder_path: resolved_dir.to_string_lossy().into_owned(),
            folder_name,
            product: read_dbf_entry(product_entry)?,
            invoice: read_dbf_entry(invoice_entry)?,
            po_hi: read_dbf_entry(po_hi_entry)?,
            eod: read_dbf_entry(eod_entry)?,
        })
    })
    .await
    .map_err(|e| format!("DBF read failed: {e}"))?
}

#[tauri::command]
async fn read_dbf_files_incremental(
    folder_path: String,
    hints: IncrementalDbfReadHints,
) -> Result<DesktopIncrementalDbfReadResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (resolved_dir, folder_name, dbfs) = list_dbf_entries(&folder_path)?;
        let product_entry = match_dbf(&dbfs, &["product.dbf", "products.dbf"], Some("product"));
        let invoice_entry = match_dbf(&dbfs, &["invoice.dbf", "invoices.dbf"], Some("invoice"));
        let po_hi_entry = match_dbf(&dbfs, &["po_hi.dbf", "pohi.dbf", "po-hi.dbf"], Some("po_hi"))
            .or_else(|| match_dbf(&dbfs, &[], Some("pohi")));
        let eod_entry = match_dbf(&dbfs, &["eod.dbf", "eod_hi.dbf", "closeout.dbf"], None);

        Ok(DesktopIncrementalDbfReadResult {
            folder_path: resolved_dir.to_string_lossy().into_owned(),
            folder_name,
            product: read_dbf_entry_incremental(
                product_entry,
                hints.product.as_ref(),
                false,
                hints.force_full,
            )?,
            invoice: read_dbf_entry_incremental(
                invoice_entry,
                hints.invoice.as_ref(),
                true,
                hints.force_full,
            )?,
            po_hi: read_dbf_entry_incremental(
                po_hi_entry,
                hints.po_hi.as_ref(),
                true,
                hints.force_full,
            )?,
            eod: read_dbf_entry_incremental(
                eod_entry,
                hints.eod.as_ref(),
                true,
                hints.force_full,
            )?,
        })
    })
    .await
    .map_err(|e| format!("Incremental DBF read failed: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_folder,
            scan_folder,
            read_dbf_files,
            read_dbf_files_incremental,
            image_search::search_product_images,
            image_search::fetch_product_image,
            github_updates::get_app_info,
            github_updates::check_github_update,
            github_updates::download_and_install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Sales for Microbiz desktop application");
}
