// 文件系统小工具：目录创建、原子写入、时间戳。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 当前时间的毫秒时间戳。
pub fn epoch_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 把目标路径拼成 `path + ".tmp"`，不破坏非 UTF-8 路径。
fn tmp_path(target: &Path) -> PathBuf {
    let mut raw = target.as_os_str().to_os_string();
    raw.push(".tmp");
    PathBuf::from(raw)
}

pub fn ensure_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("无法创建目录 {}：{e}", dir.display()))
}

/// 原子写入：先写 `.tmp`，再替换目标文件。
/// Windows 上 rename 不能覆盖已存在文件，因此失败时先删除目标再重试一次。
pub fn write_atomic(target: &Path, contents: &str) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("目标路径不合法：{}", target.display()))?;
    ensure_dir(parent)?;

    let tmp = tmp_path(target);
    if let Err(e) = fs::write(&tmp, contents.as_bytes()) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("无法写入临时文件 {}：{e}", tmp.display()));
    }

    let result = match fs::rename(&tmp, target) {
        Ok(()) => Ok(()),
        Err(first) => {
            if target.exists() {
                fs::remove_file(target)
                    .map_err(|e| format!("无法覆盖文件 {}：{e}", target.display()))?;
                fs::rename(&tmp, target)
            } else {
                Err(first)
            }
        }
    };

    match result {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(format!("无法写入文件 {}：{e}", target.display()))
        }
    }
}

/// 只保留字母数字（含中文）、`-`、`_`，最长 `max_len` 个字符。
pub fn sanitize_stem(source_name: &str, max_len: usize) -> String {
    let file_name = Path::new(source_name)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| source_name.to_string());
    let stem = Path::new(&file_name)
        .file_stem()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or(file_name);

    let mut cleaned: String = stem
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .take(max_len)
        .collect();
    cleaned = cleaned.trim_matches(|c| c == '-' || c == '_').to_string();
    if cleaned.is_empty() {
        "project".to_string()
    } else {
        cleaned
    }
}
