// 桌面端本地存储命令：全部通过 std::fs 直接读写，不拼接 shell 命令。

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::fsutil::{ensure_dir, epoch_millis, sanitize_stem, write_atomic};
use crate::paths;
use crate::settings::{level_weight, DefaultDirectories, Settings};

const BACKUP_EXTENSION: &str = ".vsproj.bak";
const MODEL_METADATA_FILE: &str = "model.json";
const RECOVERY_FILE: &str = "recovery.json";
const MAX_SANITIZED_STEM_LEN: usize = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryRecord {
    pub saved_at: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub supported: bool,
    pub path: Option<String>,
    pub pruned: u32,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    pub id: String,
    pub path: String,
    pub size_bytes: u64,
    pub has_metadata: bool,
}

#[tauri::command]
pub fn settings_load() -> Result<Settings, String> {
    Ok(crate::settings::load_settings())
}

#[tauri::command]
pub fn settings_save(settings: Settings) -> Result<Settings, String> {
    crate::settings::save_settings(settings)
}

#[tauri::command]
pub fn default_directories() -> Result<DefaultDirectories, String> {
    Ok(DefaultDirectories::current())
}

#[tauri::command]
pub fn project_write_atomic(path: String, text: String) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("工程文件路径为空，无法保存".to_string());
    }
    write_atomic(Path::new(&path), &text)
}

#[tauri::command]
pub fn recovery_write(text: String, saved_at: String) -> Result<(), String> {
    let settings = crate::settings::load_settings();
    let dir = PathBuf::from(&settings.recovery_dir);
    ensure_dir(&dir)?;
    let record = RecoveryRecord { saved_at, text };
    let payload = serde_json::to_string_pretty(&record)
        .map_err(|e| format!("恢复记录序列化失败：{e}"))?;
    write_atomic(&dir.join(RECOVERY_FILE), &payload)
}

#[tauri::command]
pub fn recovery_read() -> Result<Option<RecoveryRecord>, String> {
    let settings = crate::settings::load_settings();
    let file = PathBuf::from(&settings.recovery_dir).join(RECOVERY_FILE);
    if !file.is_file() {
        return Ok(None);
    }
    match fs::read_to_string(&file) {
        // 损坏的恢复文件不应导致启动失败，按“没有恢复内容”处理。
        Ok(text) => Ok(serde_json::from_str::<RecoveryRecord>(&text).ok()),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub fn recovery_clear() -> Result<(), String> {
    let settings = crate::settings::load_settings();
    let file = PathBuf::from(&settings.recovery_dir).join(RECOVERY_FILE);
    match fs::remove_file(&file) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("无法删除恢复文件 {}：{err}", file.display())),
    }
}

#[tauri::command]
pub fn backup_write(text: String, source_name: String) -> Result<BackupResult, String> {
    let settings = crate::settings::load_settings();
    let backup_dir = PathBuf::from(&settings.backup_dir);
    ensure_dir(&backup_dir)?;

    let stem = sanitize_stem(&source_name, MAX_SANITIZED_STEM_LEN);
    let file_name = format!("{stem}-{}{BACKUP_EXTENSION}", epoch_millis());
    let target = backup_dir.join(file_name);
    write_atomic(&target, &text)?;

    let pruned = prune_backups(&backup_dir, settings.backup_count)?;

    Ok(BackupResult {
        supported: true,
        path: Some(target.display().to_string()),
        pruned,
        reason: None,
    })
}

#[tauri::command]
pub fn cache_clear() -> Result<u64, String> {
    // 只清理用户配置的 cache 目录；models / recovery / backup 是不同目录，不会被触碰。
    let settings = crate::settings::load_settings();
    clear_directory_contents(&PathBuf::from(&settings.cache_dir))
}

#[tauri::command]
pub fn models_list() -> Result<Vec<ModelEntry>, String> {
    let settings = crate::settings::load_settings();
    let model_dir = PathBuf::from(&settings.model_dir);
    let entries = match fs::read_dir(&model_dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(format!("无法读取模型目录 {}：{err}", model_dir.display())),
    };

    let mut models: Vec<ModelEntry> = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| format!("无法读取模型目录 {}：{e}", model_dir.display()))?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        models.push(ModelEntry {
            id: entry.file_name().to_string_lossy().to_string(),
            path: path.display().to_string(),
            size_bytes: dir_size(&path),
            has_metadata: path.join(MODEL_METADATA_FILE).is_file(),
        });
    }
    models.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(models)
}

#[tauri::command]
pub fn log_append(
    level: String,
    scope: String,
    message: String,
    detail: Option<String>,
) -> Result<(), String> {
    let settings = crate::settings::load_settings();
    if level_weight(&level) < level_weight(&settings.log_level) {
        return Ok(());
    }

    let log_dir = paths::log_dir();
    ensure_dir(&log_dir)?;

    let line = format!(
        "{} [{}] [{}] {} {}\n",
        epoch_millis(),
        level.trim().to_ascii_uppercase(),
        scope,
        message,
        detail.unwrap_or_default()
    );

    let file = paths::log_file();
    let mut handle = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file)
        .map_err(|e| format!("无法打开日志文件 {}：{e}", file.display()))?;
    handle
        .write_all(line.as_bytes())
        .map_err(|e| format!("无法写入日志文件 {}：{e}", file.display()))?;
    handle
        .flush()
        .map_err(|e| format!("无法写入日志文件 {}：{e}", file.display()))
}

/// 递归统计目录下所有普通文件的大小之和，读取失败的项按 0 计。
fn dir_size(dir: &Path) -> u64 {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return 0,
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(file_type) if file_type.is_dir() => total += dir_size(&path),
            Ok(file_type) if file_type.is_file() => {
                total += entry.metadata().map(|m| m.len()).unwrap_or(0);
            }
            _ => {}
        }
    }
    total
}

/// 删除目录下的所有文件与子目录，返回删除的文件数量。
fn clear_directory_contents(dir: &Path) -> Result<u64, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(err) => return Err(format!("无法读取缓存目录 {}：{err}", dir.display())),
    };

    let mut removed = 0u64;
    for entry in entries {
        let entry = entry.map_err(|e| format!("无法读取缓存目录 {}：{e}", dir.display()))?;
        let path = entry.path();
        let file_type = entry
            .file_type()
            .map_err(|e| format!("无法读取缓存项 {}：{e}", path.display()))?;
        if file_type.is_dir() {
            removed += clear_directory_contents(&path)?;
            fs::remove_dir_all(&path)
                .map_err(|e| format!("无法删除缓存目录 {}：{e}", path.display()))?;
        } else {
            fs::remove_file(&path)
                .map_err(|e| format!("无法删除缓存文件 {}：{e}", path.display()))?;
            removed += 1;
        }
    }
    Ok(removed)
}

/// 按修改时间从新到旧保留 `keep` 个备份，返回被删除的数量。
fn prune_backups(dir: &Path, keep: u32) -> Result<u32, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(err) => return Err(format!("无法读取备份目录 {}：{err}", dir.display())),
    };

    let mut backups: Vec<(SystemTime, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if !name.ends_with(BACKUP_EXTENSION) || !path.is_file() {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(UNIX_EPOCH);
        backups.push((modified, path));
    }

    backups.sort_by(|a, b| b.0.cmp(&a.0));

    let mut pruned = 0u32;
    for (_, path) in backups.into_iter().skip(keep as usize) {
        fs::remove_file(&path)
            .map_err(|e| format!("无法删除旧备份 {}：{e}", path.display()))?;
        pruned += 1;
    }
    Ok(pruned)
}
