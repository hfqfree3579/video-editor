// 设置读写：缺失或损坏时回退默认值，返回前统一 normalize。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

use crate::fsutil::{ensure_dir, write_atomic};
use crate::paths;

const DEFAULT_BACKUP_COUNT: u32 = 3;
const DEFAULT_AUTOSAVE_INTERVAL_MS: u32 = 2000;
const DEFAULT_PREVIEW_QUALITY: &str = "full";
const DEFAULT_LOG_LEVEL: &str = "info";
const MAX_RECENT_PROJECTS: usize = 10;

const PREVIEW_QUALITIES: [&str; 3] = ["full", "half", "quarter"];
const LOG_LEVELS: [&str; 4] = ["debug", "info", "warn", "error"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// 空字符串表示使用默认目录。
    pub cache_dir: String,
    pub model_dir: String,
    pub recovery_dir: String,
    pub backup_dir: String,
    pub backup_count: u32,
    pub autosave_interval_ms: u32,
    pub preview_quality: String,
    pub log_level: String,
    pub recent_projects: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            cache_dir: String::new(),
            model_dir: String::new(),
            recovery_dir: String::new(),
            backup_dir: String::new(),
            backup_count: DEFAULT_BACKUP_COUNT,
            autosave_interval_ms: DEFAULT_AUTOSAVE_INTERVAL_MS,
            preview_quality: DEFAULT_PREVIEW_QUALITY.to_string(),
            log_level: DEFAULT_LOG_LEVEL.to_string(),
            recent_projects: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultDirectories {
    pub data_dir: String,
    pub config_dir: String,
    pub cache_dir: String,
    pub model_dir: String,
    pub recovery_dir: String,
    pub backup_dir: String,
    pub log_dir: String,
}

impl DefaultDirectories {
    pub fn current() -> Self {
        Self {
            data_dir: paths::data_dir().display().to_string(),
            config_dir: paths::config_dir().display().to_string(),
            cache_dir: paths::cache_dir().display().to_string(),
            model_dir: paths::model_dir().display().to_string(),
            recovery_dir: paths::recovery_dir().display().to_string(),
            backup_dir: paths::backup_dir().display().to_string(),
            log_dir: paths::log_dir().display().to_string(),
        }
    }
}

fn pick_dir(value: &str, fallback: PathBuf) -> String {
    if value.trim().is_empty() {
        fallback.display().to_string()
    } else {
        value.trim().to_string()
    }
}

fn clamp_or_default(value: u32, min: u32, max: u32, fallback: u32) -> u32 {
    if value == 0 {
        fallback
    } else {
        value.clamp(min, max)
    }
}

fn normalize_one_of(value: &str, allowed: &[&str], fallback: &str) -> String {
    let lowered = value.trim().to_ascii_lowercase();
    if allowed.iter().any(|item| *item == lowered) {
        lowered
    } else {
        fallback.to_string()
    }
}

pub fn normalize(raw: Settings) -> Settings {
    let mut recent: Vec<String> = Vec::new();
    for item in raw.recent_projects {
        let trimmed = item.trim().to_string();
        if trimmed.is_empty() || recent.iter().any(|existing| *existing == trimmed) {
            continue;
        }
        recent.push(trimmed);
        if recent.len() >= MAX_RECENT_PROJECTS {
            break;
        }
    }

    Settings {
        cache_dir: pick_dir(&raw.cache_dir, paths::cache_dir()),
        model_dir: pick_dir(&raw.model_dir, paths::model_dir()),
        recovery_dir: pick_dir(&raw.recovery_dir, paths::recovery_dir()),
        backup_dir: pick_dir(&raw.backup_dir, paths::backup_dir()),
        backup_count: clamp_or_default(raw.backup_count, 1, 20, DEFAULT_BACKUP_COUNT),
        autosave_interval_ms: clamp_or_default(
            raw.autosave_interval_ms,
            1000,
            120_000,
            DEFAULT_AUTOSAVE_INTERVAL_MS,
        ),
        preview_quality: normalize_one_of(
            &raw.preview_quality,
            &PREVIEW_QUALITIES,
            DEFAULT_PREVIEW_QUALITY,
        ),
        log_level: normalize_one_of(&raw.log_level, &LOG_LEVELS, DEFAULT_LOG_LEVEL),
        recent_projects: recent,
    }
}

/// 读取设置：文件不存在、读取失败或 JSON 损坏都回退默认值（不报错）。
pub fn load_settings() -> Settings {
    match fs::read_to_string(paths::settings_file()) {
        Ok(text) => match serde_json::from_str::<Settings>(&text) {
            Ok(settings) => normalize(settings),
            Err(_) => normalize(Settings::default()),
        },
        Err(_) => normalize(Settings::default()),
    }
}

/// 保存设置：normalize 后确保目录存在并原子写入。
pub fn save_settings(settings: Settings) -> Result<Settings, String> {
    let normalized = normalize(settings);

    for dir in [
        &normalized.cache_dir,
        &normalized.model_dir,
        &normalized.recovery_dir,
        &normalized.backup_dir,
    ] {
        ensure_dir(&PathBuf::from(dir))?;
    }
    ensure_dir(&paths::config_dir())?;

    let payload = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("设置序列化失败：{e}"))?;
    write_atomic(&paths::settings_file(), &payload)?;
    Ok(normalized)
}

/// 日志级别权重，未知级别按 info 处理。
pub fn level_weight(level: &str) -> u32 {
    match level.trim().to_ascii_lowercase().as_str() {
        "debug" => 10,
        "info" => 20,
        "warn" => 30,
        "error" => 40,
        _ => 20,
    }
}
