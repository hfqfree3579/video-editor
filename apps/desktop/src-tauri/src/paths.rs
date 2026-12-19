// 本地存储目录约定：配置在 %APPDATA%，数据在 %LOCALAPPDATA%。
// 环境变量缺失时统一回退到系统临时目录下的 VideoStudio。

use std::path::PathBuf;

const APP_DIR_NAME: &str = "VideoStudio";

fn env_root(var: &str) -> PathBuf {
    match std::env::var(var) {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value).join(APP_DIR_NAME),
        _ => std::env::temp_dir().join(APP_DIR_NAME),
    }
}

/// 配置目录：%APPDATA%\VideoStudio
pub fn config_dir() -> PathBuf {
    env_root("APPDATA")
}

/// 数据目录：%LOCALAPPDATA%\VideoStudio
pub fn data_dir() -> PathBuf {
    env_root("LOCALAPPDATA")
}

pub fn cache_dir() -> PathBuf {
    data_dir().join("cache")
}

pub fn model_dir() -> PathBuf {
    data_dir().join("models")
}

pub fn recovery_dir() -> PathBuf {
    data_dir().join("recovery")
}

pub fn backup_dir() -> PathBuf {
    data_dir().join("backup")
}

pub fn log_dir() -> PathBuf {
    data_dir().join("logs")
}

pub fn settings_file() -> PathBuf {
    config_dir().join("settings.json")
}

pub fn log_file() -> PathBuf {
    log_dir().join("videostudio.log")
}
