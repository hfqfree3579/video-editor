//! FFmpeg / ffprobe 媒体服务：真实探测、缩略图、波形、MP4 导出。
//!
//! 约定（docs/ARCHITECTURE.md ADR-03）：
//! - 只通过参数数组调用固定可执行文件，不拼接 shell 命令；
//! - 前端只传受控的渲染计划，不传任意 ffmpeg 参数；
//! - 进度来自 `-progress pipe:1`，取消通过终止子进程实现。

use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ---------------------------------------------------------------------------
// 可执行文件定位
// ---------------------------------------------------------------------------

/// 查找 ffmpeg / ffprobe：环境变量 → 打包资源目录 → 可执行文件同级 → 开发仓库 → PATH。
pub fn resolve_binaries(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = std::env::var("VIDEOSTUDIO_BIN_DIR") {
        candidates.push(PathBuf::from(dir));
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("resources").join("bin"));
        candidates.push(resource_dir.join("bin"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("resources").join("bin"));
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("bin"),
    );

    for dir in candidates {
        let ffmpeg = dir.join(exe_name("ffmpeg"));
        let ffprobe = dir.join(exe_name("ffprobe"));
        if ffmpeg.is_file() && ffprobe.is_file() {
            return Ok((ffmpeg, ffprobe));
        }
    }

    if find_on_path("ffmpeg").is_some() && find_on_path("ffprobe").is_some() {
        return Ok((PathBuf::from(exe_name("ffmpeg")), PathBuf::from(exe_name("ffprobe"))));
    }

    Err(format!(
        "未找到 ffmpeg/ffprobe。已查找：{}。请把二进制放入 resources/bin 或设置 VIDEOSTUDIO_BIN_DIR。",
        env!("CARGO_MANIFEST_DIR")
    ))
}

fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let candidate = dir.join(exe_name(name));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn base_command(program: &PathBuf) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

// ---------------------------------------------------------------------------
// 探测
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Rational {
    pub num: u32,
    pub den: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VideoProbe {
    pub codec: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub frame_rate: Option<Rational>,
    pub rotation: u32,
    pub pixel_format: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AudioProbe {
    pub codec: Option<String>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
    pub bit_rate: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub duration_us: i64,
    pub container: Option<String>,
    pub video: Option<VideoProbe>,
    pub audio: Option<AudioProbe>,
}

fn value_str(value: &serde_json::Value, key: &str) -> Option<String> {
    value.get(key).and_then(|item| item.as_str()).map(str::to_string)
}

fn value_u64(value: &serde_json::Value, key: &str) -> Option<u64> {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .and_then(|text| text.parse::<u64>().ok())
        .or_else(|| value.get(key).and_then(|item| item.as_u64()))
}

fn parse_rational(text: &str) -> Option<Rational> {
    let (num, den) = text.split_once('/')?;
    let num: u32 = num.parse().ok()?;
    let den: u32 = den.parse().ok()?;
    if num == 0 || den == 0 {
        return None;
    }
    Some(Rational { num, den })
}

/// 用 ffprobe 读取真实元数据；duration 统一换算为整数微秒。
pub fn probe_sync(app: &AppHandle, path: &str) -> Result<ProbeResult, String> {
    let (_, ffprobe) = resolve_binaries(app)?;
    let output = base_command(&ffprobe)
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path,
        ])
        .output()
        .map_err(|error| format!("启动 ffprobe 失败：{error}"))?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffprobe 读取失败：{}", message.trim()));
    }
    let root: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|error| format!("ffprobe 输出解析失败：{error}"))?;
    let streams = root
        .get("streams")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default();

    let mut video: Option<VideoProbe> = None;
    let mut audio: Option<AudioProbe> = None;
    for stream in &streams {
        let kind = value_str(stream, "codec_type").unwrap_or_default();
        if kind == "video" && video.is_none() {
            let frame_rate = value_str(stream, "avg_frame_rate")
                .filter(|text| text != "0/0")
                .or_else(|| value_str(stream, "r_frame_rate"))
                .and_then(|text| parse_rational(&text));
            let mut rotation = 0u32;
            if let Some(list) = stream.get("side_data_list").and_then(|value| value.as_array()) {
                for item in list {
                    if let Some(value) = item.get("rotation").and_then(|value| value.as_f64()) {
                        rotation = normalize_rotation(value);
                    }
                }
            }
            if rotation == 0 {
                if let Some(tags) = stream.get("tags") {
                    if let Some(text) = tags.get("rotate").and_then(|value| value.as_str()) {
                        if let Ok(value) = text.parse::<f64>() {
                            rotation = normalize_rotation(value);
                        }
                    }
                }
            }
            video = Some(VideoProbe {
                codec: value_str(stream, "codec_name"),
                width: value_u64(stream, "width").map(|value| value as u32),
                height: value_u64(stream, "height").map(|value| value as u32),
                frame_rate,
                rotation,
                pixel_format: value_str(stream, "pix_fmt"),
            });
        } else if kind == "audio" && audio.is_none() {
            audio = Some(AudioProbe {
                codec: value_str(stream, "codec_name"),
                sample_rate: value_u64(stream, "sample_rate").map(|value| value as u32),
                channels: value_u64(stream, "channels").map(|value| value as u32),
                bit_rate: value_u64(stream, "bit_rate"),
            });
        }
    }

    let duration_seconds = root
        .get("format")
        .and_then(|format| format.get("duration"))
        .and_then(|value| value.as_str())
        .and_then(|text| text.parse::<f64>().ok())
        .or_else(|| {
            video
                .as_ref()
                .and_then(|_| {
                    root.get("format")
                        .and_then(|format| format.get("duration"))
                        .and_then(|value| value.as_f64())
                })
        })
        .unwrap_or(0.0);

    Ok(ProbeResult {
        duration_us: (duration_seconds * 1_000_000.0).round() as i64,
        container: root
            .get("format")
            .and_then(|format| value_str(format, "format_name")),
        video,
        audio,
    })
}

fn normalize_rotation(value: f64) -> u32 {
    let rounded = ((value.round() as i64) % 360 + 360) % 360;
    match rounded {
        90 => 90,
        180 => 180,
        270 => 270,
        _ => 0,
    }
}

#[tauri::command]
pub fn media_probe(app: AppHandle, path: String) -> Result<ProbeResult, String> {
    probe_sync(&app, &path)
}

// ---------------------------------------------------------------------------
// 缩略图与波形
// ---------------------------------------------------------------------------

/// 抽取真实视频帧，返回可直接展示的 data URL（JPEG）。
#[tauri::command]
pub fn media_thumbnail(
    app: AppHandle,
    path: String,
    at_us: i64,
    width: u32,
) -> Result<String, String> {
    let (ffmpeg, _) = resolve_binaries(&app)?;
    let seconds = format!("{:.3}", (at_us.max(0) as f64) / 1_000_000.0);
    let scale = format!("scale={}:-2", width.clamp(64, 640));
    let output = base_command(&ffmpeg)
        .args([
            "-v",
            "error",
            "-ss",
            &seconds,
            "-i",
            &path,
            "-frames:v",
            "1",
            "-vf",
            &scale,
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "pipe:1",
        ])
        .output()
        .map_err(|error| format!("启动 ffmpeg 失败：{error}"))?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err(format!(
            "缩略图生成失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&output.stdout);
    Ok(format!("data:image/jpeg;base64,{encoded}"))
}

#[tauri::command]
pub fn media_waveform(app: AppHandle, path: String, buckets: u32) -> Result<Vec<f32>, String> {
    let (ffmpeg, _) = resolve_binaries(&app)?;
    let output = base_command(&ffmpeg)
        .args([
            "-v",
            "error",
            "-i",
            &path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .output()
        .map_err(|error| format!("启动 ffmpeg 失败：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "波形提取失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let samples: Vec<i16> = output
        .stdout
        .chunks_exact(2)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    if samples.is_empty() {
        return Ok(vec![0.0; buckets.max(1) as usize]);
    }
    let count = buckets.clamp(32, 2000) as usize;
    let per_bucket = (samples.len() as f64 / count as f64).max(1.0);
    let mut peaks = Vec::with_capacity(count);
    for index in 0..count {
        let start = (index as f64 * per_bucket) as usize;
        let end = (((index + 1) as f64 * per_bucket) as usize).min(samples.len());
        let mut peak = 0i32;
        for sample in &samples[start.min(samples.len())..end] {
            peak = peak.max((*sample as i32).abs());
        }
        peaks.push((peak as f32 / i16::MAX as f32).clamp(0.0, 1.0));
    }
    Ok(peaks)
}

// ---------------------------------------------------------------------------
// 编码器探测
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EncoderInfo {
    pub h264_mf: bool,
    pub libopenh264: bool,
    pub aac: bool,
    pub ffmpeg_version: String,
    pub license_note: String,
}

#[tauri::command]
pub fn media_encoders(app: AppHandle) -> Result<EncoderInfo, String> {
    let (ffmpeg, _) = resolve_binaries(&app)?;
    let version_output = base_command(&ffmpeg)
        .args(["-hide_banner", "-version"])
        .output()
        .map_err(|error| format!("启动 ffmpeg 失败：{error}"))?;
    let version_text = String::from_utf8_lossy(&version_output.stdout);
    let ffmpeg_version = version_text
        .lines()
        .next()
        .unwrap_or("ffmpeg")
        .trim()
        .to_string();
    let encoders_output = base_command(&ffmpeg)
        .args(["-hide_banner", "-encoders"])
        .output()
        .map_err(|error| format!("读取编码器列表失败：{error}"))?;
    let encoders = String::from_utf8_lossy(&encoders_output.stdout).to_string();
    Ok(EncoderInfo {
        h264_mf: encoders.contains(" h264_mf "),
        libopenh264: encoders.contains(" libopenh264 "),
        aac: encoders.contains(" aac "),
        ffmpeg_version,
        license_note: "FFmpeg n8.1 LGPL 构建；不使用 GPL 的 libx264，优先 h264_mf，回退 libopenh264".into(),
    })
}

// ---------------------------------------------------------------------------
// 渲染计划
// ---------------------------------------------------------------------------

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transform {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub rotation_deg: f64,
    pub opacity: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TextAnimation {
    #[serde(default, rename = "in")]
    pub r#in: String,
    #[serde(default)]
    pub out: String,
    #[serde(default)]
    pub duration_us: i64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderTextSpec {
    pub content: String,
    pub font_family: String,
    pub font_size_px: f64,
    pub font_weight: u32,
    pub color: String,
    pub background_color: Option<String>,
    pub align: String,
    pub line_height: f64,
    pub stroke_color: Option<String>,
    pub stroke_width_px: f64,
    #[serde(default)]
    pub shadow_color: Option<String>,
    #[serde(default)]
    pub shadow_offset_px: f64,
    #[serde(default)]
    pub animation: Option<TextAnimation>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderEffect {
    pub effect_type: String,
    #[serde(default)]
    pub params: serde_json::Map<String, serde_json::Value>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderKeyframePoint {
    pub t_us: i64,
    pub value: f64,
    #[serde(default)]
    pub interp: String,
}

/// 变换关键帧；时间相对图层起点（转场提前段已计入）。
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TransformKeyframes {
    #[serde(default)]
    pub x: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub y: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub scale: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub rotation_deg: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub opacity: Vec<RenderKeyframePoint>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderMaskPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderMaskSize {
    pub width: f64,
    pub height: f64,
}

/// 蒙版参数关键帧；时间相对图层起点，geq 内以 T 求值。
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MaskKeyframes {
    #[serde(default)]
    pub x: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub y: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub width: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub height: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub rotation_deg: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub feather: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub expansion: Vec<RenderKeyframePoint>,
    #[serde(default)]
    pub opacity: Vec<RenderKeyframePoint>,
}

/// 蒙版；坐标与尺寸归一化到图层画面。
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderMask {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub points: Vec<RenderMaskPoint>,
    pub position: RenderMaskPoint,
    pub size: RenderMaskSize,
    #[serde(default)]
    pub rotation_deg: f64,
    #[serde(default)]
    pub feather: f64,
    #[serde(default)]
    pub expansion: f64,
    #[serde(default = "one")]
    pub opacity: f64,
    #[serde(default)]
    pub inverted: bool,
    #[serde(default)]
    pub keyframes: Option<MaskKeyframes>,
}

fn one() -> f64 {
    1.0
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderLayer {
    /// video / image / solid / text
    pub kind: String,
    pub path: Option<String>,
    pub color: Option<String>,
    pub start_us: i64,
    pub duration_us: i64,
    pub source_in_us: i64,
    pub speed_num: u32,
    pub speed_den: u32,
    pub fit: String,
    pub transform: Transform,
    pub crop: Option<Crop>,
    pub label: String,
    #[serde(default)]
    pub text: Option<RenderTextSpec>,
    #[serde(default)]
    pub effects: Vec<RenderEffect>,
    #[serde(default)]
    pub transform_keyframes: Option<TransformKeyframes>,
    #[serde(default)]
    pub masks: Vec<RenderMask>,
    #[serde(default)]
    pub fade_in_us: i64,
    #[serde(default)]
    pub fade_out_us: i64,
    /// 擦除转场时长（微秒），0 表示无。
    #[serde(default)]
    pub wipe_in_us: i64,
    #[serde(default)]
    pub wipe_out_us: i64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderAudio {
    pub path: String,
    pub start_us: i64,
    pub duration_us: i64,
    pub source_in_us: i64,
    pub speed_num: u32,
    pub speed_den: u32,
    pub volume: f64,
    #[serde(default)]
    pub fade_in_us: i64,
    #[serde(default)]
    pub fade_out_us: i64,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RenderPlan {
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub duration_us: i64,
    pub output_path: String,
    pub audio_sample_rate: u32,
    pub audio_channels: u32,
    pub background: String,
    pub layers: Vec<RenderLayer>,
    pub audio: Vec<RenderAudio>,
    pub encoder_preference: String,
    pub video_bitrate: u64,
    pub audio_bitrate: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgressEvent {
    pub stage: String,
    pub progress: Option<f64>,
    pub out_time_us: Option<i64>,
    pub fps: Option<f64>,
    pub message: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub output_path: String,
    pub encoder: String,
    pub size_bytes: u64,
    pub elapsed_ms: u64,
    pub verified: Option<ProbeResult>,
    pub warning: Option<String>,
}

#[derive(Default)]
pub struct ExportState {
    pub cancel: Arc<AtomicBool>,
    pub child: Arc<Mutex<Option<Child>>>,
}

fn seconds(us: i64) -> String {
    format!("{:.6}", us.max(0) as f64 / 1_000_000.0)
}

fn even(value: f64) -> u32 {
    let rounded = value.round().max(2.0) as u32;
    rounded - (rounded % 2)
}

fn effect_number(
    params: &serde_json::Map<String, serde_json::Value>,
    key: &str,
    fallback: f64,
) -> f64 {
    params
        .get(key)
        .and_then(|value| value.as_f64())
        .filter(|value| value.is_finite())
        .unwrap_or(fallback)
}

fn effect_string(params: &serde_json::Map<String, serde_json::Value>, key: &str) -> Option<String> {
    params
        .get(key)
        .and_then(|value| value.as_str())
        .map(str::to_string)
}

fn hex_color(value: &str) -> String {
    let trimmed = value.trim();
    if let Some(hex) = trimmed.strip_prefix('#') {
        format!("0x{hex}")
    } else if trimmed.starts_with("0x") {
        trimmed.to_string()
    } else {
        format!("0x{trimmed}")
    }
}

/** FFmpeg filter 参数中的路径转义：统一正斜杠并转义冒号/单引号。 */
fn escape_filter_path(path: &std::path::Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace(':', "\\:")
        .replace('\'', "\\'")
}

fn resolve_font(family: &str, weight: u32) -> Result<PathBuf, String> {
    let bold = weight >= 600;
    let candidates: &[&str] = match family {
        "SimHei" => &["C:\\Windows\\Fonts\\simhei.ttf"],
        "Arial" => {
            if bold {
                &["C:\\Windows\\Fonts\\arialbd.ttf", "C:\\Windows\\Fonts\\arial.ttf"]
            } else {
                &["C:\\Windows\\Fonts\\arial.ttf"]
            }
        }
        "Times New Roman" => {
            if bold {
                &["C:\\Windows\\Fonts\\timesbd.ttf", "C:\\Windows\\Fonts\\times.ttf"]
            } else {
                &["C:\\Windows\\Fonts\\times.ttf"]
            }
        }
        _ => {
            if bold {
                &["C:\\Windows\\Fonts\\msyhbd.ttc", "C:\\Windows\\Fonts\\msyh.ttc"]
            } else {
                &["C:\\Windows\\Fonts\\msyh.ttc"]
            }
        }
    };
    for candidate in candidates {
        let path = PathBuf::from(candidate);
        if path.is_file() {
            return Ok(path);
        }
    }
    for fallback in [
        "C:\\Windows\\Fonts\\msyh.ttc",
        "C:\\Windows\\Fonts\\arial.ttf",
        "C:\\Windows\\Fonts\\simhei.ttf",
    ] {
        let path = PathBuf::from(fallback);
        if path.is_file() {
            return Ok(path);
        }
    }
    Err("未找到可用字体（msyh/arial/simhei），无法渲染文字层".into())
}

fn write_text_file(index: usize, content: &str) -> Result<PathBuf, String> {
    let path = std::env::temp_dir().join(format!(
        "videostudio-text-{}-{index}.txt",
        std::process::id()
    ));
    std::fs::write(&path, content).map_err(|error| format!("写入文字临时文件失败：{error}"))?;
    Ok(path)
}

/// 临时文件守卫：导出结束（成功/失败/取消）时统一清理文字文本文件。
struct TempFiles(Vec<PathBuf>);

impl Drop for TempFiles {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn effects_filter(effects: &[RenderEffect], plan: &RenderPlan) -> String {
    // 按用户排序逐个追加滤镜，保证预览与导出的效果顺序一致。
    let mut parts: Vec<String> = Vec::new();
    for effect in effects {
        match effect.effect_type.as_str() {
            "brightness" => {
                let value = effect_number(&effect.params, "value", 1.0) - 1.0;
                if value.abs() > 0.0001 {
                    parts.push(format!("hue=b={:.4}", value.clamp(-1.0, 1.0)));
                }
            }
            "contrast" => {
                let contrast = effect_number(&effect.params, "value", 1.0);
                if (contrast - 1.0).abs() > 0.0001 {
                    // 用围绕 0.5 中灰的线性曲线实现对比度；LGPL 构建不含 eq。
                    let low = (0.5 - 0.5 * contrast).clamp(0.0, 1.0);
                    let high = (0.5 + 0.5 * contrast).clamp(0.0, 1.0);
                    parts.push(format!("curves=all='0/{low:.4} 0.5/0.5 1/{high:.4}'"));
                }
            }
            "saturation" => {
                let value = effect_number(&effect.params, "value", 1.0);
                if (value - 1.0).abs() > 0.0001 {
                    parts.push(format!("hue=s={:.4}", value.clamp(0.0, 4.0)));
                }
            }
            "temperature" => {
                let kelvin = effect_number(&effect.params, "value", 6500.0).clamp(1_000.0, 40_000.0);
                parts.push(format!("colortemperature=temperature={kelvin:.0}"));
            }
            "blur" => {
                let sigma = effect_number(&effect.params, "value", 0.0)
                    * (plan.height as f64 / 1080.0)
                    * 2.0;
                if sigma > 0.01 {
                    parts.push(format!("gblur=sigma={sigma:.2}"));
                }
            }
            "chroma-key" => {
                let color = effect_string(&effect.params, "color").unwrap_or_else(|| "#00ff00".into());
                let similarity = effect_number(&effect.params, "similarity", 0.1).clamp(0.01, 1.0);
                let blend = effect_number(&effect.params, "blend", 0.0).clamp(0.0, 1.0);
                parts.push(format!(
                    "chromakey=color={}:similarity={similarity:.3}:blend={blend:.3}",
                    hex_color(&color)
                ));
            }
            _ => {}
        }
    }
    parts.join(",")
}

fn text_layer_filter(
    layer: &RenderLayer,
    plan: &RenderPlan,
    index: usize,
) -> Result<(String, PathBuf), String> {
    let spec = layer
        .text
        .as_ref()
        .ok_or_else(|| format!("图层「{}」缺少文字内容", layer.label))?;
    if spec.content.trim().is_empty() {
        return Err(format!("图层「{}」的文字为空", layer.label));
    }
    let font = resolve_font(&spec.font_family, spec.font_weight)?;
    let text_file = write_text_file(index, &spec.content)?;
    let font_arg = escape_filter_path(&font);
    let text_arg = escape_filter_path(&text_file);
    let scale = (plan.height as f64 / 1080.0) * layer.transform.scale.max(0.05);
    let font_size = (spec.font_size_px * scale).max(6.0);
    let line_spacing = ((spec.line_height - 1.0) * font_size).max(0.0);
    let opacity = layer.transform.opacity.clamp(0.0, 1.0);
    let font_color = format!("{}@{opacity:.3}", hex_color(&spec.color));
    let mut extras = format!(
        ":fontsize={font_size:.2}:fontcolor={font_color}:line_spacing={line_spacing:.2}"
    );
    if spec.stroke_width_px > 0.0 {
        if let Some(stroke) = &spec.stroke_color {
            extras.push_str(&format!(
                ":borderw={:.2}:bordercolor={}",
                spec.stroke_width_px * scale,
                hex_color(stroke)
            ));
        }
    }
    if let Some(background) = &spec.background_color {
        let border = (font_size * 0.25).max(4.0);
        extras.push_str(&format!(
            ":box=1:boxcolor={}@0.65:boxborderw={border:.0}",
            hex_color(background)
        ));
    }
    if let Some(shadow) = &spec.shadow_color {
        let offset = (spec.shadow_offset_px * scale).max(0.0);
        if offset > 0.0 {
            extras.push_str(&format!(
                ":shadowcolor={}:shadowx={offset:.2}:shadowy={offset:.2}",
                hex_color(shadow)
            ));
        }
    }
    let layer_duration_s = (layer.duration_us.max(0) as f64) / 1_000_000.0;
    let animation = spec
        .animation
        .as_ref()
        .and_then(|animation| text_animation_exprs(animation, layer_duration_s));
    if let Some((alpha, _)) = &animation {
        if let Some(expr) = alpha {
            extras.push_str(&format!(":alpha='{expr}'"));
        }
    }
    let x = match spec.align.as_str() {
        "left" => format!("{:.6}*w", layer.transform.x.clamp(0.0, 1.0)),
        "right" => format!("{:.6}*w-text_w", layer.transform.x.clamp(0.0, 1.0)),
        _ => format!("{:.6}*w-text_w/2", layer.transform.x.clamp(0.0, 1.0)),
    };
    let base_y = format!("{:.6}*h-text_h/2", layer.transform.y.clamp(0.0, 1.0));
    // 滑动动画的 y 偏移表达式含逗号，必须整体加单引号。
    let y = match &animation {
        Some((_, Some(offset))) => format!("'{base_y}{offset}'"),
        _ => base_y,
    };
    let drawtext = format!(
        "drawtext=fontfile='{font_arg}':textfile='{text_arg}'{extras}:x={x}:y={y}"
    );
    Ok((drawtext, text_file))
}

/// 文字入场/出场动画：返回 (alpha 表达式, 相对基线的 y 偏移表达式)。
/// 时间变量 t 相对图层起点；位移幅度为画面高度的 8%，与预览求值保持一致。
fn text_animation_exprs(
    animation: &TextAnimation,
    layer_duration_s: f64,
) -> Option<(Option<String>, Option<String>)> {
    let in_kind = animation.r#in.as_str();
    let out_kind = animation.out.as_str();
    let known = |kind: &str| matches!(kind, "fade" | "slide-up" | "slide-down");
    if !known(in_kind) && !known(out_kind) {
        return None;
    }
    let anim_s = ((animation.duration_us.max(0) as f64) / 1_000_000.0)
        .clamp(0.0, 2.0)
        .min(layer_duration_s.max(0.0));
    if anim_s <= 0.001 {
        return None;
    }
    const RATIO: f64 = 0.08;
    let in_progress = format!("min(1,t/{anim_s:.6})");
    let out_progress = format!("min(1,max(0,({layer_duration_s:.6}-t)/{anim_s:.6}))");

    let mut alpha_parts: Vec<String> = Vec::new();
    if in_kind == "fade" {
        alpha_parts.push(in_progress.clone());
    }
    if out_kind == "fade" {
        alpha_parts.push(out_progress.clone());
    }
    let alpha = match alpha_parts.len() {
        0 => None,
        1 => Some(alpha_parts[0].clone()),
        _ => Some(format!("min({},{})", alpha_parts[0], alpha_parts[1])),
    };

    let mut offset = String::new();
    match in_kind {
        "slide-up" => offset.push_str(&format!("+{RATIO:.6}*h*(1-{in_progress})")),
        "slide-down" => offset.push_str(&format!("-{RATIO:.6}*h*(1-{in_progress})")),
        _ => {}
    }
    match out_kind {
        "slide-up" => offset.push_str(&format!("-{RATIO:.6}*h*(1-{out_progress})")),
        "slide-down" => offset.push_str(&format!("+{RATIO:.6}*h*(1-{out_progress})")),
        _ => {}
    }
    let offset = if offset.is_empty() { None } else { Some(offset) };
    Some((alpha, offset))
}

/// 把关键帧点编译成 FFmpeg 时间表达式；返回 None 表示该参数不参与动画。
/// offset_us 用于全局时间轴（overlay 的 t），图层内滤镜传 0。
fn keyframe_expr(
    points: &[RenderKeyframePoint],
    duration_us: i64,
    time_var: &str,
    offset_us: i64,
) -> Option<String> {
    if points.is_empty() {
        return None;
    }
    let mut sorted = points.to_vec();
    sorted.sort_by(|a, b| a.t_us.cmp(&b.t_us));
    let duration = (duration_us.max(0) as f64) / 1_000_000.0;
    let offset = (offset_us.max(0) as f64) / 1_000_000.0;
    let local = format!("(min(max(({time_var}-{offset:.6}),0),{duration:.6}))");
    let last = sorted.last()?;
    if sorted.len() == 1 {
        return Some(format!("{:.6}", last.value));
    }
    let mut expr = format!("{:.6}", last.value);
    for pair in sorted.windows(2).rev() {
        let from = &pair[0];
        let to = &pair[1];
        let from_t = from.t_us as f64 / 1_000_000.0;
        let to_t = to.t_us as f64 / 1_000_000.0;
        let span = (to_t - from_t).max(0.000001);
        let ratio = format!("(({local}-{from_t:.6})/{span:.6})");
        let eased = match from.interp.as_str() {
            "easeIn" => format!("(({ratio})*({ratio}))"),
            "easeOut" => format!("(1-(1-({ratio}))*(1-({ratio})))"),
            "easeInOut" | "bezier" => format!("(({ratio})*({ratio})*(3-2*({ratio})))"),
            _ => ratio,
        };
        let value = format!(
            "{:.6}+({:.6}-{:.6})*({eased})",
            from.value, to.value, from.value
        );
        expr = format!("if(lt({local},{to_t:.6}),{value},{expr})");
    }
    Some(expr)
}

fn transform_keyframes(layer: &RenderLayer) -> Option<&TransformKeyframes> {
    layer.transform_keyframes.as_ref()
}

/// 生成缩放/裁切/旋转/效果/透明度/淡入淡出滤镜链（不含时间与叠加）。
fn visual_filters(layer: &RenderLayer, plan: &RenderPlan) -> Result<String, String> {
    let speed = layer.speed_num as f64 / layer.speed_den.max(1) as f64;
    // 缩放关键帧代替静态缩放：先按 1.0 铺满基准框，再逐帧缩放。
    let scale_kf = transform_keyframes(layer)
        .and_then(|kf| keyframe_expr(&kf.scale, layer.duration_us, "t", 0));
    let base_scale = if scale_kf.is_some() {
        1.0
    } else {
        layer.transform.scale
    };
    let target_w = even(plan.width as f64 * base_scale);
    let target_h = even(plan.height as f64 * base_scale);

    let mut parts: Vec<String> = vec!["setpts=PTS-STARTPTS".into()];
    if (speed - 1.0).abs() > 0.0001 {
        parts.push(format!("setpts=PTS/{speed:.6}"));
    }
    if let Some(crop) = &layer.crop {
        let width = (1.0 - crop.left - crop.right).clamp(0.01, 1.0);
        let height = (1.0 - crop.top - crop.bottom).clamp(0.01, 1.0);
        parts.push(format!(
            "crop=iw*{width:.6}:ih*{height:.6}:iw*{:.6}:ih*{:.6}",
            crop.left, crop.top
        ));
    }
    match layer.fit.as_str() {
        "cover" => {
            parts.push(format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=increase"
            ));
            parts.push(format!("crop={target_w}:{target_h}"));
        }
        "fill" => parts.push(format!("scale={target_w}:{target_h}")),
        _ => {
            parts.push(format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease"
            ));
            parts.push(format!(
                "pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:color=black@0"
            ));
        }
    }
    if let Some(expr) = &scale_kf {
        let scale_expr = format!("max(0.05,({expr}))");
        parts.push(format!(
            "scale=w='trunc(iw*({scale_expr})/2)*2':h='trunc(ih*({scale_expr})/2)*2':eval=frame"
        ));
    }
    // 蒙版在旋转前按图层本地坐标裁切，与预览的“先蒙版再旋转”一致。
    if let Some(mask) = mask_filter(layer) {
        parts.push("format=rgba".into());
        parts.push(mask);
    }
    let rotation_kf = transform_keyframes(layer)
        .and_then(|kf| keyframe_expr(&kf.rotation_deg, layer.duration_us, "t", 0));
    if let Some(expr) = rotation_kf {
        parts.push(format!("rotate='({expr})*PI/180':fillcolor=black@0"));
    } else if layer.transform.rotation_deg.abs() > 0.01 {
        let radians = layer.transform.rotation_deg * std::f64::consts::PI / 180.0;
        parts.push(format!("rotate={radians:.6}:fillcolor=black@0"));
    }
    let effects = effects_filter(&layer.effects, plan);
    if !effects.is_empty() {
        parts.push(effects);
    }
    parts.push("format=rgba".into());
    let opacity_kf = transform_keyframes(layer)
        .and_then(|kf| keyframe_expr(&kf.opacity, layer.duration_us, "T", 0));
    if opacity_kf.is_none() && layer.transform.opacity < 0.999 {
        parts.push(format!(
            "colorchannelmixer=aa={:.4}",
            layer.transform.opacity.clamp(0.0, 1.0)
        ));
    }
    let duration = layer.duration_us as f64 / 1_000_000.0;
    if layer.fade_in_us > 0 {
        parts.push(format!(
            "fade=t=in:st=0:d={:.6}:alpha=1",
            layer.fade_in_us as f64 / 1_000_000.0
        ));
    }
    if layer.fade_out_us > 0 {
        let start = (duration - layer.fade_out_us as f64 / 1_000_000.0).max(0.0);
        parts.push(format!(
            "fade=t=out:st={start:.6}:d={:.6}:alpha=1",
            layer.fade_out_us as f64 / 1_000_000.0
        ));
    }
    if let Some(alpha) = alpha_filter(layer, opacity_kf.as_deref()) {
        parts.push(alpha);
    }
    Ok(parts.join(","))
}

/// 擦除遮罩表达式（不含 geq 包装）；无擦除时返回 None。
fn wipe_alpha_expression(layer: &RenderLayer) -> Option<String> {
    if layer.wipe_in_us <= 0 && layer.wipe_out_us <= 0 {
        return None;
    }
    let duration = layer.duration_us as f64 / 1_000_000.0;
    let wipe_in = layer.wipe_in_us as f64 / 1_000_000.0;
    let wipe_out = layer.wipe_out_us as f64 / 1_000_000.0;
    let full = "alpha(X,Y)";
    let reveal_in = if layer.wipe_in_us > 0 {
        format!("if(lt(X,W*T/{wipe_in:.6}),{full},0)")
    } else {
        full.to_string()
    };
    let reveal_out = if layer.wipe_out_us > 0 {
        format!(
            "if(gt(T,{:.6}),if(lt(X,W*({duration:.6}-T)/{wipe_out:.6}),{full},0),{full})",
            (duration - wipe_out).max(0.0)
        )
    } else {
        full.to_string()
    };
    let expression = if layer.wipe_in_us > 0 {
        format!("if(lt(T,{wipe_in:.6}),{reveal_in},{reveal_out})")
    } else {
        reveal_out
    };
    Some(expression)
}

/// 蒙版参数取值：有关键帧时编译成 T 表达式，否则用静态值。
fn mask_field_expr(
    points: Option<&Vec<RenderKeyframePoint>>,
    fallback: f64,
    duration_us: i64,
) -> String {
    points
        .and_then(|list| keyframe_expr(list, duration_us, "T", 0))
        .unwrap_or_else(|| format!("{fallback:.6}"))
}

/// 单个蒙版的 alpha 表达式；坐标归一化到当前图层帧（W/H）。
fn mask_alpha_expr(mask: &RenderMask, duration_us: i64) -> Option<String> {
    let kf = mask.keyframes.as_ref();
    let opacity = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.opacity),
            mask.opacity.clamp(0.0, 1.0),
            duration_us
        )
    );
    let feather = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.feather),
            mask.feather.clamp(0.0, 1.0),
            duration_us
        )
    );
    let expansion = format!(
        "min(1,max(-1,{}))",
        mask_field_expr(
            kf.map(|item| &item.expansion),
            mask.expansion.clamp(-1.0, 1.0),
            duration_us
        )
    );
    let mask_width = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.width),
            mask.size.width.clamp(0.0, 1.0),
            duration_us
        )
    );
    let mask_height = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.height),
            mask.size.height.clamp(0.0, 1.0),
            duration_us
        )
    );
    let position_x = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.x),
            mask.position.x.clamp(0.0, 1.0),
            duration_us
        )
    );
    let position_y = format!(
        "max(0,min(1,{}))",
        mask_field_expr(
            kf.map(|item| &item.y),
            mask.position.y.clamp(0.0, 1.0),
            duration_us
        )
    );
    let rotation = mask_field_expr(kf.map(|item| &item.rotation_deg), mask.rotation_deg, duration_us);

    let alpha = match mask.kind.as_str() {
        "rectangle" | "ellipse" => {
            let half_w = format!("max(1,(({mask_width})/2+({expansion}))*W)");
            let half_h = format!("max(1,(({mask_height})/2+({expansion}))*H)");
            let cx = format!("({position_x})*W");
            let cy = format!("({position_y})*H");
            let theta = format!("({rotation})*PI/180");
            let cos = format!("cos({theta})");
            let sin = format!("sin({theta})");
            let local_x = format!("((X-({cx}))*{cos}+(Y-({cy}))*{sin})");
            let local_y = format!("(-(X-({cx}))*{sin}+(Y-({cy}))*{cos})");
            let distance = if mask.kind == "rectangle" {
                format!("max(abs({local_x})-{half_w},abs({local_y})-{half_h})")
            } else {
                let norm =
                    format!("sqrt(pow(({local_x})/({half_w}),2)+pow(({local_y})/({half_h}),2))");
                format!("(({norm})-1)*min({half_w},{half_h})")
            };
            format!("max(0,min(1,1-({distance})/max(0.000001,({feather})*min(W,H))))")
        }
        "linear-gradient" => {
            let from = mask
                .points
                .first()
                .cloned()
                .unwrap_or(RenderMaskPoint { x: 0.5, y: 0.0 });
            let to = mask
                .points
                .get(1)
                .cloned()
                .unwrap_or(RenderMaskPoint { x: 0.5, y: 1.0 });
            let dx = to.x - from.x;
            let dy = to.y - from.y;
            let denom = (dx * dx + dy * dy).max(0.000001);
            let projection = format!(
                "min(1,max(0,((X/W-{:.6})*{dx:.6}+(Y/H-{:.6})*{dy:.6})/{denom:.6}))",
                from.x, from.y
            );
            format!("min(1,max(0,(1-({projection}))/max(0.000001,{feather})))")
        }
        _ => return None,
    };
    let inverted = if mask.inverted {
        format!("(1-({alpha}))")
    } else {
        alpha
    };
    Some(format!("({inverted})*{opacity}"))
}

/// 多蒙版取交集后乘到现有 alpha 上；无蒙版返回 None。
fn mask_filter(layer: &RenderLayer) -> Option<String> {
    let mut parts = Vec::new();
    for mask in &layer.masks {
        if let Some(expr) = mask_alpha_expr(mask, layer.duration_us) {
            parts.push(expr);
        }
    }
    if parts.is_empty() {
        return None;
    }
    let expression = format!("alpha(X,Y)*{}", parts.join("*"));
    Some(format!(
        "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='{expression}'"
    ))
}

/// 合成擦除遮罩与关键帧不透明度，输出单个 geq；两者都没有时返回 None。
fn alpha_filter(layer: &RenderLayer, opacity: Option<&str>) -> Option<String> {
    let wipe = wipe_alpha_expression(layer);
    let expression = match (wipe, opacity) {
        (Some(wipe), Some(opacity)) => {
            format!("({wipe})*max(0,min(1,({opacity})))")
        }
        (Some(wipe), None) => wipe,
        (None, Some(opacity)) => format!("alpha(X,Y)*max(0,min(1,({opacity})))"),
        (None, None) => return None,
    };
    Some(format!(
        "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='{expression}'"
    ))
}

/// 纯色/文字层没有关键帧，沿用简单的擦除遮罩。
fn wipe_filter(layer: &RenderLayer) -> Option<String> {
    wipe_alpha_expression(layer).map(|expression| {
        format!("geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='{expression}'")
    })
}

fn encoder_candidates(plan: &RenderPlan) -> Result<Vec<&'static str>, String> {
    match plan.encoder_preference.as_str() {
        "software" => Ok(vec!["libopenh264"]),
        "hardware" => Ok(vec!["h264_mf"]),
        _ => Ok(vec!["h264_mf", "libopenh264"]),
    }
}

/// 构建 ffmpeg 参数；视频层按数组顺序自下而上叠加。返回参数与需清理的临时文件。
fn build_args(plan: &RenderPlan, encoder: &str) -> Result<(Vec<String>, Vec<PathBuf>), String> {
    if plan.duration_us <= 0 {
        return Err("时间线为空，无法导出".into());
    }
    if plan.fps_num == 0 || plan.fps_den == 0 {
        return Err("帧率非法，无法导出".into());
    }
    let duration = seconds(plan.duration_us);
    let fps = format!("{}/{}", plan.fps_num, plan.fps_den);

    let mut args: Vec<String> = vec!["-hide_banner".into(), "-loglevel".into(), "error".into()];
    let mut inputs: Vec<String> = Vec::new();
    let mut temp_files: Vec<PathBuf> = Vec::new();
    // 每个视觉层的输入索引与滤镜输出标签；纯色/文字层没有输入文件，用 MAX 占位。
    let mut layer_inputs: Vec<u32> = Vec::new();
    let mut input_count = 0u32;

    for layer in &plan.layers {
        match layer.kind.as_str() {
            "video" | "image" => {
                let path = layer
                    .path
                    .clone()
                    .ok_or_else(|| format!("图层「{}」缺少素材路径", layer.label))?;
                if layer.kind == "image" {
                    inputs.push("-loop".into());
                    inputs.push("1".into());
                    inputs.push("-t".into());
                    inputs.push(seconds(layer.start_us + layer.duration_us + 1_000_000));
                }
                inputs.push("-i".into());
                inputs.push(path);
                layer_inputs.push(input_count);
                input_count += 1;
            }
            "solid" | "text" => layer_inputs.push(u32::MAX),
            other => {
                return Err(format!("图层类型 {other} 暂不支持 FFmpeg 导出"))
            }
        }
    }
    for audio in &plan.audio {
        inputs.push("-i".into());
        inputs.push(audio.path.clone());
        input_count += 1;
    }
    let audio_input_base = input_count - plan.audio.len() as u32;

    let mut graph: Vec<String> = Vec::new();
    graph.push(format!(
        "color=c={}:s={}x{}:d={duration}:r={fps}[base0]",
        plan.background, plan.width, plan.height
    ));

    let mut base_label = "base0".to_string();
    for (index, layer) in plan.layers.iter().enumerate() {
        let start = seconds(layer.start_us);
        let end = seconds(layer.start_us + layer.duration_us);
        let label = format!("l{index}");
        match layer.kind.as_str() {
            "video" | "image" => {
                let input = layer_inputs[index];
                let speed = layer.speed_num as f64 / layer.speed_den.max(1) as f64;
                let source_duration = (layer.duration_us as f64 * speed / 1_000_000.0).max(0.001);
                let filters = visual_filters(layer, plan)?;
                graph.push(format!(
                    "[{input}:v]trim=start={}:duration={source_duration:.6},{filters},setpts=PTS+{start}/TB[{label}]",
                    seconds(layer.source_in_us)
                ));
            }
            "solid" => {
                let color = layer.color.clone().unwrap_or_else(|| "#000000".into());
                let opacity = layer.transform.opacity.clamp(0.0, 1.0);
                let width = even(plan.width as f64 * layer.transform.scale);
                let height = even(plan.height as f64 * layer.transform.scale);
                let duration = (layer.duration_us as f64) / 1_000_000.0;
                let mut solid_chain = format!(
                    "color=c={color}:s={width}x{height}:d={duration:.6}:r={fps},format=rgba,colorchannelmixer=aa={opacity:.4}"
                );
                if layer.fade_in_us > 0 {
                    solid_chain.push_str(&format!(
                        ",fade=t=in:st=0:d={:.6}:alpha=1",
                        layer.fade_in_us as f64 / 1_000_000.0
                    ));
                }
                if layer.fade_out_us > 0 {
                    let fade_start = (duration - layer.fade_out_us as f64 / 1_000_000.0).max(0.0);
                    solid_chain.push_str(&format!(
                        ",fade=t=out:st={fade_start:.6}:d={:.6}:alpha=1",
                        layer.fade_out_us as f64 / 1_000_000.0
                    ));
                }
                if let Some(wipe) = wipe_filter(layer) {
                    solid_chain.push_str(&format!(",{wipe}"));
                }
                graph.push(format!(
                    "{solid_chain},setpts=PTS-STARTPTS+{start}/TB[{label}]"
                ));
            }
            "text" => {
                let (drawtext, text_file) = text_layer_filter(layer, plan, index)?;
                temp_files.push(text_file);
                let duration = (layer.duration_us as f64) / 1_000_000.0;
                let mut text_chain =
                    format!("color=c=black@0.0:s={}x{}:d={duration:.6}:r={fps},format=rgba,{drawtext}", plan.width, plan.height);
                if layer.fade_in_us > 0 {
                    text_chain.push_str(&format!(
                        ",fade=t=in:st=0:d={:.6}:alpha=1",
                        layer.fade_in_us as f64 / 1_000_000.0
                    ));
                }
                if layer.fade_out_us > 0 {
                    let fade_start = (duration - layer.fade_out_us as f64 / 1_000_000.0).max(0.0);
                    text_chain.push_str(&format!(
                        ",fade=t=out:st={fade_start:.6}:d={:.6}:alpha=1",
                        layer.fade_out_us as f64 / 1_000_000.0
                    ));
                }
                if let Some(wipe) = wipe_filter(layer) {
                    text_chain.push_str(&format!(",{wipe}"));
                }
                graph.push(format!(
                    "{text_chain},setpts=PTS-STARTPTS+{start}/TB[{label}]"
                ));
            }
            _ => unreachable!(),
        }
        // 位置关键帧使用全局时间轴 t，需扣除图层起点；表达式含逗号，必须加单引号。
        let x = transform_keyframes(layer)
            .and_then(|kf| keyframe_expr(&kf.x, layer.duration_us, "t", layer.start_us))
            .map(|expr| format!("'max(0,min(1,({expr})))*W-w/2'"))
            .unwrap_or_else(|| format!("{:.6}*W-w/2", layer.transform.x.clamp(0.0, 1.0)));
        let y = transform_keyframes(layer)
            .and_then(|kf| keyframe_expr(&kf.y, layer.duration_us, "t", layer.start_us))
            .map(|expr| format!("'max(0,min(1,({expr})))*H-h/2'"))
            .unwrap_or_else(|| format!("{:.6}*H-h/2", layer.transform.y.clamp(0.0, 1.0)));
        let next = format!("base{}", index + 1);
        graph.push(format!(
            "[{base_label}][{label}]overlay=x={x}:y={y}:enable='between(t,{start},{end})'[{next}]"
        ));
        base_label = next;
    }
    graph.push(format!("[{base_label}]format=yuv420p[vout]"));

    // 音频：裁剪 → 变速 → 音量 → 延迟，再混音。
    let mut audio_labels: Vec<String> = Vec::new();
    for (index, audio) in plan.audio.iter().enumerate() {
        let input = audio_input_base + index as u32;
        let label = format!("a{index}");
        let speed = audio.speed_num as f64 / audio.speed_den.max(1) as f64;
        let source_duration = (audio.duration_us as f64 * speed / 1_000_000.0).max(0.001);
        let mut filters = vec![
            format!(
                "atrim=start={}:duration={source_duration:.6}",
                seconds(audio.source_in_us)
            ),
            "asetpts=PTS-STARTPTS".to_string(),
            format!("volume={:.4}", audio.volume.clamp(0.0, 2.0)),
        ];
        let tempo = speed.clamp(0.5, 2.0);
        if (tempo - 1.0).abs() > 0.0001 {
            filters.push(format!("atempo={tempo:.6}"));
        }
        let clip_duration = audio.duration_us as f64 / 1_000_000.0;
        if audio.fade_in_us > 0 {
            filters.push(format!(
                "afade=t=in:st=0:d={:.6}",
                audio.fade_in_us as f64 / 1_000_000.0
            ));
        }
        if audio.fade_out_us > 0 {
            let start = (clip_duration - audio.fade_out_us as f64 / 1_000_000.0).max(0.0);
            filters.push(format!(
                "afade=t=out:st={start:.6}:d={:.6}",
                audio.fade_out_us as f64 / 1_000_000.0
            ));
        }
        let delay_ms = audio.start_us.max(0) / 1000;
        if delay_ms > 0 {
            filters.push(format!("adelay=delays={delay_ms}:all=1"));
        }
        graph.push(format!("[{input}:a]{}[{label}]", filters.join(",")));
        audio_labels.push(label);
    }

    if audio_labels.is_empty() {
        graph.push(format!(
            "anullsrc=r={}:cl={},atrim=0:{duration}[aout]",
            plan.audio_sample_rate,
            if plan.audio_channels >= 2 { "stereo" } else { "mono" }
        ));
    } else if audio_labels.len() == 1 {
        let only = &audio_labels[0];
        graph.push(format!("[{only}]atrim=0:{duration},asetpts=PTS-STARTPTS[aout]"));
    } else {
        let joined = audio_labels
            .iter()
            .map(|label| format!("[{label}]"))
            .collect::<String>();
        graph.push(format!(
            "{joined}amix=inputs={}:duration=longest:normalize=0,atrim=0:{duration},asetpts=PTS-STARTPTS[aout]",
            audio_labels.len()
        ));
    }

    for item in &inputs {
        args.push(item.clone());
    }
    args.push("-filter_complex".into());
    args.push(graph.join(";"));

    args.push("-map".into());
    args.push("[vout]".into());
    args.push("-map".into());
    args.push("[aout]".into());
    args.push("-c:v".into());
    args.push(encoder.into());
    args.push("-b:v".into());
    args.push(plan.video_bitrate.to_string());
    args.push("-maxrate".into());
    args.push(plan.video_bitrate.to_string());
    args.push("-bufsize".into());
    args.push((plan.video_bitrate * 2).to_string());
    args.push("-pix_fmt".into());
    args.push("yuv420p".into());
    args.push("-r".into());
    args.push(fps);
    args.push("-c:a".into());
    args.push("aac".into());
    args.push("-b:a".into());
    args.push(plan.audio_bitrate.to_string());
    args.push("-ar".into());
    args.push(plan.audio_sample_rate.to_string());
    args.push("-ac".into());
    args.push(plan.audio_channels.clamp(1, 2).to_string());
    args.push("-movflags".into());
    args.push("+faststart".into());
    args.push("-t".into());
    args.push(duration);
    args.push("-progress".into());
    args.push("pipe:1".into());
    args.push("-nostats".into());
    args.push("-y".into());
    args.push(plan.output_path.clone());
    Ok((args, temp_files))
}

fn run_ffmpeg_with<F: FnMut(ExportProgressEvent)>(
    ffmpeg: &PathBuf,
    plan: &RenderPlan,
    encoder: &str,
    state: &ExportState,
    mut on_progress: F,
) -> Result<(), String> {
    let (args, temp_files) = build_args(plan, encoder)?;
    // 守卫在函数任意返回路径上清理文字临时文件。
    let _temp_guard = TempFiles(temp_files);
    on_progress(ExportProgressEvent {
        stage: "starting".into(),
        progress: None,
        out_time_us: None,
        fps: None,
        message: Some(format!("使用 {encoder} 编码")),
    });

    state.cancel.store(false, Ordering::SeqCst);
    let mut child = base_command(ffmpeg)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("启动 ffmpeg 失败：{error}"))?;
    let stdout = child.stdout.take().ok_or("无法读取 ffmpeg 进度输出")?;
    let stderr = child.stderr.take().ok_or("无法读取 ffmpeg 错误输出")?;
    *state.child.lock().map_err(|_| "导出状态锁失效")? = Some(child);

    let stderr_handle = std::thread::spawn(move || {
        let mut buffer = String::new();
        let mut reader = BufReader::new(stderr);
        let _ = reader.read_to_string(&mut buffer);
        buffer
    });

    let reader = BufReader::new(stdout);
    let mut last_percent: i64 = -1;
    for line in reader.lines() {
        let line = line.map_err(|error| format!("读取 ffmpeg 进度失败：{error}"))?;
        if let Some(value) = line.strip_prefix("out_time_us=") {
            if let Ok(out_time_us) = value.trim().parse::<i64>() {
                let progress = (out_time_us as f64 / plan.duration_us as f64).clamp(0.0, 1.0);
                let percent = (progress * 100.0).round() as i64;
                if percent != last_percent {
                    last_percent = percent;
                    on_progress(ExportProgressEvent {
                        stage: "encoding".into(),
                        progress: Some(progress),
                        out_time_us: Some(out_time_us),
                        fps: None,
                        message: None,
                    });
                }
            }
        } else if let Some(value) = line.strip_prefix("fps=") {
            if let Ok(fps) = value.trim().parse::<f64>() {
                on_progress(ExportProgressEvent {
                    stage: "encoding".into(),
                    progress: None,
                    out_time_us: None,
                    fps: Some(fps),
                    message: None,
                });
            }
        } else if line.starts_with("progress=end") {
            on_progress(ExportProgressEvent {
                stage: "finalizing".into(),
                progress: Some(1.0),
                out_time_us: Some(plan.duration_us),
                fps: None,
                message: None,
            });
        }
    }

    let wait_result = {
        let mut slot = state.child.lock().map_err(|_| "导出状态锁失效")?;
        slot.take().map(|mut child| child.wait())
    };
    let stderr_text = stderr_handle.join().unwrap_or_default();

    let status = match wait_result {
        Some(Ok(status)) => status,
        Some(Err(error)) => {
            if state.cancel.load(Ordering::SeqCst) {
                let _ = std::fs::remove_file(&plan.output_path);
                return Err("EXPORT_CANCELED: 已取消导出".into());
            }
            return Err(format!("等待 ffmpeg 结束失败：{error}"));
        }
        None => return Err("ffmpeg 进程状态丢失".into()),
    };

    if state.cancel.load(Ordering::SeqCst) {
        let _ = std::fs::remove_file(&plan.output_path);
        return Err("EXPORT_CANCELED: 已取消导出".into());
    }
    if !status.success() {
        let _ = std::fs::remove_file(&plan.output_path);
        let detail = stderr_text.trim();
        let detail = if detail.is_empty() { "未知错误" } else { detail };
        return Err(format!("FFmpeg 导出失败：{detail}"));
    }
    Ok(())
}

fn run_ffmpeg(
    app: &AppHandle,
    plan: &RenderPlan,
    encoder: &str,
    state: &ExportState,
    on_event: &Channel<ExportProgressEvent>,
) -> Result<(), String> {
    let (ffmpeg, _) = resolve_binaries(app)?;
    run_ffmpeg_with(&ffmpeg, plan, encoder, state, |event| {
        let _ = on_event.send(event);
    })
}

#[tauri::command]
pub async fn export_mp4(
    app: AppHandle,
    state: State<'_, ExportState>,
    job: RenderPlan,
    on_event: Channel<ExportProgressEvent>,
) -> Result<ExportResult, String> {
    let cancel = state.cancel.clone();
    let child = state.child.clone();
    let worker_state = ExportState { cancel, child };
    let app_handle = app.clone();
    let started = Instant::now();
    let output_path = job.output_path.clone();

    let outcome = tauri::async_runtime::spawn_blocking(move || -> Result<(String, Option<String>), String> {
        let candidates = encoder_candidates(&job)?;
        let mut last_error = String::new();
        for (index, encoder) in candidates.iter().enumerate() {
            match run_ffmpeg(&app_handle, &job, encoder, &worker_state, &on_event) {
                Ok(()) => {
                    let mut warning = None;
                    if let Some(first) = candidates.first() {
                        if index > 0 {
                            warning = Some(format!(
                                "{first} 不可用，已自动回退到 {encoder}"
                            ));
                        }
                    }
                    return Ok(((*encoder).to_string(), warning));
                }
                Err(error) => {
                    if error.starts_with("EXPORT_CANCELED") {
                        return Err(error);
                    }
                    last_error = error;
                    // 仅在硬件编码失败时回退到软件编码。
                    if *encoder != "h264_mf" {
                        break;
                    }
                }
            }
        }
        Err(last_error)
    })
    .await
    .map_err(|error| format!("导出任务异常：{error}"))??;

    let (encoder, warning) = outcome;
    let metadata = std::fs::metadata(&output_path)
        .map_err(|error| format!("导出文件不存在或不可读：{error}"))?;
    if metadata.len() == 0 {
        return Err("导出文件为空".into());
    }
    let verified = probe_sync(&app, &output_path).ok();

    Ok(ExportResult {
        output_path,
        encoder,
        size_bytes: metadata.len(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        verified,
        warning,
    })
}

#[tauri::command]
pub fn export_cancel(state: State<'_, ExportState>) -> Result<(), String> {
    state.cancel.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = state.child.lock() {
        if let Some(child) = slot.as_mut() {
            let _ = child.kill();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn bin(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("bin")
            .join(name)
    }

    fn base_plan(input: &str, output: &str) -> RenderPlan {
        RenderPlan {
            width: 320,
            height: 180,
            fps_num: 25,
            fps_den: 1,
            duration_us: 2_000_000,
            output_path: output.to_string(),
            audio_sample_rate: 48_000,
            audio_channels: 2,
            background: "#000000".into(),
            layers: vec![RenderLayer {
                kind: "video".into(),
                path: Some(input.to_string()),
                color: None,
                start_us: 0,
                duration_us: 2_000_000,
                source_in_us: 0,
                speed_num: 1,
                speed_den: 1,
                fit: "contain".into(),
                transform: Transform {
                    x: 0.5,
                    y: 0.5,
                    scale: 1.0,
                    rotation_deg: 0.0,
                    opacity: 1.0,
                },
                crop: None,
                label: "测试片段".into(),
                transform_keyframes: None,
            masks: Vec::new(),
                text: None,
                effects: Vec::new(),
                fade_in_us: 0,
                fade_out_us: 0,
                wipe_in_us: 0,
                wipe_out_us: 0,
            }],
            audio: vec![RenderAudio {
                path: input.to_string(),
                start_us: 0,
                duration_us: 2_000_000,
                source_in_us: 0,
                speed_num: 1,
                speed_den: 1,
                volume: 1.0,
                fade_in_us: 0,
                fade_out_us: 0,
            }],
            encoder_preference: "auto".into(),
            video_bitrate: 800_000,
            audio_bitrate: 128_000,
        }
    }

    #[test]
    fn build_args_maps_video_and_audio() {
        let plan = base_plan("in.mp4", "out.mp4");
        let (args, temp_files) = build_args(&plan, "h264_mf").expect("args");
        assert!(temp_files.is_empty());
        let joined = args.join(" ");
        assert!(joined.contains("-c:v h264_mf"));
        assert!(joined.contains("-map [vout]"));
        assert!(joined.contains("-map [aout]"));
        assert!(joined.contains("overlay="));
        assert!(joined.contains("amix") || joined.contains("atrim=0:2.000000"));
        assert!(joined.ends_with("out.mp4"));
    }

    #[test]
    fn build_args_rejects_text_layer_without_content() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].kind = "text".into();
        plan.layers[0].path = None;
        assert!(build_args(&plan, "h264_mf").is_err());
    }

    #[test]
    fn build_args_maps_text_effects_and_fades() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].effects = vec![RenderEffect {
            effect_type: "brightness".into(),
            params: serde_json::json!({ "value": 1.2 })
                .as_object()
                .cloned()
                .unwrap_or_default(),
        }];
        plan.layers[0].fade_in_us = 200_000;
        plan.audio[0].fade_out_us = 300_000;
        plan.layers.push(RenderLayer {
            kind: "text".into(),
            path: None,
            color: None,
            start_us: 0,
            duration_us: 2_000_000,
            source_in_us: 0,
            speed_num: 1,
            speed_den: 1,
            fit: "contain".into(),
            transform: Transform {
                x: 0.5,
                y: 0.8,
                scale: 1.0,
                rotation_deg: 0.0,
                opacity: 1.0,
            },
            crop: None,
            label: "文字层".into(),
            transform_keyframes: None,
            masks: Vec::new(),
            text: Some(RenderTextSpec {
                content: "测试文字\n第二行".into(),
                font_family: "Microsoft YaHei".into(),
                font_size_px: 48.0,
                font_weight: 600,
                color: "#ffffff".into(),
                background_color: Some("#000000".into()),
                align: "center".into(),
                line_height: 1.3,
                stroke_color: Some("#000000".into()),
                stroke_width_px: 3.0,
                shadow_color: Some("#000000".into()),
                shadow_offset_px: 2.0,
                animation: None,
            }),
            effects: Vec::new(),
            fade_in_us: 0,
            fade_out_us: 0,
            wipe_in_us: 200_000,
            wipe_out_us: 0,
        });

        let (args, temp_files) = build_args(&plan, "h264_mf").expect("args");
        assert_eq!(temp_files.len(), 1);
        assert!(temp_files[0].is_file());
        let joined = args.join(" ");
        assert!(joined.contains("drawtext="));
        assert!(joined.contains("textfile='"));
        assert!(joined.contains("hue=b="));
        assert!(joined.contains("fade=t=in:st=0:d=0.200000:alpha=1"));
        assert!(joined.contains("afade=t=out:st=1.700000:d=0.300000"));
        assert!(joined.contains("geq="));
        assert!(joined.contains("W*T/0.200000"));
        let guard = TempFiles(temp_files.clone());
        drop(guard);
        assert!(temp_files.iter().all(|path| !path.exists()));
    }

    fn animated_text_layer(animation: TextAnimation, duration_us: i64) -> RenderLayer {
        RenderLayer {
            kind: "text".into(),
            path: None,
            color: None,
            start_us: 0,
            duration_us,
            source_in_us: 0,
            speed_num: 1,
            speed_den: 1,
            fit: "contain".into(),
            transform: Transform {
                x: 0.5,
                y: 0.5,
                scale: 1.0,
                rotation_deg: 0.0,
                opacity: 1.0,
            },
            crop: None,
            label: "动画文字".into(),
            transform_keyframes: None,
            masks: Vec::new(),
            text: Some(RenderTextSpec {
                content: "TEST".into(),
                font_family: "Microsoft YaHei".into(),
                font_size_px: 360.0,
                font_weight: 600,
                color: "#ffffff".into(),
                background_color: None,
                align: "center".into(),
                line_height: 1.3,
                stroke_color: None,
                stroke_width_px: 0.0,
                shadow_color: None,
                shadow_offset_px: 0.0,
                animation: Some(animation),
            }),
            effects: Vec::new(),
            fade_in_us: 0,
            fade_out_us: 0,
            wipe_in_us: 0,
            wipe_out_us: 0,
        }
    }

    #[test]
    fn build_args_maps_text_animation() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.audio.clear();
        plan.layers = vec![animated_text_layer(
            TextAnimation {
                r#in: "fade".into(),
                out: "slide-up".into(),
                duration_us: 500_000,
            },
            2_000_000,
        )];
        let (args, _) = build_args(&plan, "h264_mf").expect("args");
        let joined = args.join(" ");
        assert!(
            joined.contains(":alpha='min(1,t/0.500000)'"),
            "缺少文字淡入表达式：{joined}"
        );
        assert!(
            joined.contains("-0.080000*h*(1-min(1,max(0,(2.000000-t)/0.500000)))"),
            "缺少文字上滑退出偏移：{joined}"
        );
    }

    #[test]
    fn export_text_animation_fades_in() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-text-animation");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let output = dir.join("fade.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan("unused", &output_text);
        plan.audio.clear();
        plan.layers = vec![animated_text_layer(
            TextAnimation {
                r#in: "fade".into(),
                out: "none".into(),
                duration_us: 1_500_000,
            },
            2_000_000,
        )];

        run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &ExportState::default(), |_| {})
            .expect("文字动画导出失败");

        let frame_at = |at: &str| -> Vec<u8> {
            let frame = base_command(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    at,
                    "-i",
                    &output_text,
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ])
                .output()
                .expect("抽取文字动画帧");
            assert!(frame.status.success(), "抽帧失败：{at}");
            assert_eq!(frame.stdout.len(), 320 * 180 * 3, "抽帧尺寸异常：{at}");
            frame.stdout
        };
        let max_luma = |data: &[u8]| {
            data.iter()
                .step_by(3)
                .map(|value| *value)
                .max()
                .unwrap_or(0)
        };

        let start = max_luma(&frame_at("0.05"));
        let end = max_luma(&frame_at("1.900"));
        assert!(start < 60, "淡入起点文字应接近透明，实际最亮 {start}");
        assert!(end > 150, "淡入完成后文字应清晰，实际最亮 {end}");
    }

    /// 抽取 320×180 RGB 帧，供像素与亮度统计断言使用。
    fn raw_frame_at(ffmpeg: &PathBuf, video: &str, at: &str) -> Vec<u8> {
        let frame = base_command(ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                at,
                "-i",
                video,
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ])
            .output()
            .expect("抽取测试帧");
        assert!(frame.status.success(), "抽帧失败：{at}");
        assert_eq!(frame.stdout.len(), 320 * 180 * 3, "抽帧尺寸异常：{at}");
        frame.stdout
    }

    /// 按亮度加权计算文字像素的垂直重心（像素行号）。
    fn text_centroid_y(data: &[u8]) -> f64 {
        let (width, height) = (320usize, 180usize);
        let mut weighted = 0.0;
        let mut total = 0.0;
        for y in 0..height {
            for x in 0..width {
                let offset = (y * width + x) * 3;
                let luma = data[offset]
                    .max(data[offset + 1])
                    .max(data[offset + 2]) as f64;
                if luma > 40.0 {
                    weighted += y as f64 * luma;
                    total += luma;
                }
            }
        }
        assert!(total > 0.0, "帧中没有可见文字像素");
        weighted / total
    }

    #[test]
    fn export_text_slide_animations_move_vertically() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-text-slide");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let export = |name: &str, animation: TextAnimation| -> String {
            let output = dir.join(format!("{name}.mp4"));
            let output_text = output.to_string_lossy().to_string();
            let mut plan = base_plan("unused", &output_text);
            plan.audio.clear();
            plan.layers = vec![animated_text_layer(animation, 2_000_000)];
            run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &ExportState::default(), |_| {})
                .expect("文字滑动动画导出失败");
            output_text
        };

        let up = export(
            "slide-up",
            TextAnimation {
                r#in: "slide-up".into(),
                out: "slide-up".into(),
                duration_us: 700_000,
            },
        );
        let up_start = text_centroid_y(&raw_frame_at(&ffmpeg, &up, "0.05"));
        let up_middle = text_centroid_y(&raw_frame_at(&ffmpeg, &up, "1.000"));
        let up_end = text_centroid_y(&raw_frame_at(&ffmpeg, &up, "1.900"));
        eprintln!("上滑重心：起点 {up_start:.1} 中段 {up_middle:.1} 终点 {up_end:.1}");
        assert!(
            up_start > up_middle + 5.0,
            "上滑入场应从下方进入：起点重心 {up_start:.1}，中段 {up_middle:.1}"
        );
        assert!(
            up_end < up_middle - 5.0,
            "上滑退出应向上升起：终点重心 {up_end:.1}，中段 {up_middle:.1}"
        );

        let down = export(
            "slide-down",
            TextAnimation {
                r#in: "slide-down".into(),
                out: "none".into(),
                duration_us: 700_000,
            },
        );
        let down_start = text_centroid_y(&raw_frame_at(&ffmpeg, &down, "0.05"));
        let down_end = text_centroid_y(&raw_frame_at(&ffmpeg, &down, "1.500"));
        eprintln!("下滑重心：起点 {down_start:.1} 结束 {down_end:.1}");
        assert!(
            down_start < down_end - 5.0,
            "下滑入场应从上方进入：起点重心 {down_start:.1}，结束 {down_end:.1}"
        );
    }

    #[test]
    fn build_args_maps_chroma_key_effect() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].effects = vec![RenderEffect {
            effect_type: "chroma-key".into(),
            params: serde_json::json!({ "color": "#00ff00", "similarity": 0.2, "blend": 0.08 })
                .as_object()
                .cloned()
                .unwrap_or_default(),
        }];
        let (args, _) = build_args(&plan, "h264_mf").expect("args");
        let joined = args.join(" ");
        assert!(
            joined.contains("chromakey=color=0x00ff00:similarity=0.200:blend=0.080"),
            "抠像滤镜参数缺失：{joined}"
        );
    }

    fn keyframe_point(t_us: i64, value: f64) -> RenderKeyframePoint {
        RenderKeyframePoint {
            t_us,
            value,
            interp: "linear".into(),
        }
    }

    #[test]
    fn build_args_maps_transform_keyframes() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].transform_keyframes = Some(TransformKeyframes {
            x: vec![keyframe_point(0, 0.2), keyframe_point(1_000_000, 0.8)],
            y: vec![],
            scale: vec![keyframe_point(0, 0.4), keyframe_point(1_000_000, 1.0)],
            rotation_deg: vec![keyframe_point(0, 0.0), keyframe_point(1_000_000, 90.0)],
            opacity: vec![keyframe_point(0, 0.2), keyframe_point(1_000_000, 1.0)],
        });
        let (args, _) = build_args(&plan, "h264_mf").expect("args");
        let joined = args.join(" ");
        assert!(joined.contains("scale=w='trunc(iw*"), "缺少动态缩放：{joined}");
        assert!(joined.contains("rotate='("), "缺少动态旋转：{joined}");
        assert!(joined.contains("geq="), "缺少关键帧透明度：{joined}");
        assert!(
            joined.contains("overlay=x='max(0,min(1,"),
            "缺少位置关键帧表达式：{joined}"
        );
        assert!(
            !joined.contains("colorchannelmixer=aa"),
            "关键帧透明度不应再叠加静态透明度：{joined}"
        );
    }

    #[test]
    fn export_chroma_key_removes_green_screen() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-chroma");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let green = dir.join("green.png");
        let green_text = green.to_string_lossy().to_string();
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=green:s=320x180:d=1",
                "-frames:v",
                "1",
                &green_text,
            ])
            .status()
            .expect("生成绿幕图片")
            .success());

        let render = |keyed: bool| -> (u8, u8, u8) {
            let output = dir.join(if keyed { "keyed.mp4" } else { "plain.mp4" });
            let output_text = output.to_string_lossy().to_string();
            let mut plan = base_plan("unused", &output_text);
            plan.duration_us = 1_000_000;
            plan.audio.clear();

            let mut base = plan.layers[0].clone();
            base.kind = "solid".into();
            base.path = None;
            base.color = Some("#ff0000".into());
            base.start_us = 0;
            base.duration_us = 1_000_000;
            base.label = "红色底".into();
            base.effects.clear();

            let mut overlay = base.clone();
            overlay.kind = "image".into();
            overlay.path = Some(green_text.clone());
            overlay.color = None;
            overlay.label = "绿幕层".into();
            if keyed {
                overlay.effects = vec![RenderEffect {
                    effect_type: "chroma-key".into(),
                    params: serde_json::json!({
                        "color": "#008000",
                        "similarity": 0.2,
                        "blend": 0.1
                    })
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
                }];
            }
            plan.layers = vec![base, overlay];

            let state = ExportState::default();
            run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &state, |_| {}).expect("抠像导出失败");

            let frame = base_command(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    "0.5",
                    "-i",
                    &output_text,
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ])
                .output()
                .expect("抽取抠像帧");
            assert!(frame.status.success(), "抠像抽帧失败");
            assert_eq!(frame.stdout.len(), 320 * 180 * 3, "抠像抽帧尺寸异常");
            let offset = (90 * 320 + 160) * 3;
            (
                frame.stdout[offset],
                frame.stdout[offset + 1],
                frame.stdout[offset + 2],
            )
        };

        let (keyed_red, keyed_green, _) = render(true);
        assert!(
            keyed_red > 170 && keyed_green < 80,
            "抠像后中心应露出红色底，实际 RGB=({keyed_red},{keyed_green},…)"
        );
        let (plain_red, plain_green, _) = render(false);
        assert!(
            plain_green > 90 && plain_red < 80,
            "未抠像时绿幕层应覆盖红色底，实际 RGB=({plain_red},{plain_green},…)"
        );
    }

    #[test]
    fn build_args_maps_masks() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].masks = vec![RenderMask {
            kind: "rectangle".into(),
            points: vec![],
            position: RenderMaskPoint { x: 0.25, y: 0.5 },
            size: RenderMaskSize {
                width: 0.5,
                height: 1.0,
            },
            rotation_deg: 15.0,
            feather: 0.1,
            expansion: 0.0,
            opacity: 1.0,
            inverted: false,
            keyframes: None,
        }];
        let (args, _) = build_args(&plan, "h264_mf").expect("args");
        let joined = args.join(" ");
        assert!(joined.contains("geq="), "缺少蒙版 geq：{joined}");
        assert!(
            joined.contains("alpha(X,Y)*("),
            "蒙版应乘到现有 alpha 上：{joined}"
        );
        assert!(joined.contains("abs("), "矩形蒙版缺少边界判断：{joined}");
    }

    #[test]
    fn build_args_maps_mask_keyframes() {
        let mut plan = base_plan("in.mp4", "out.mp4");
        plan.layers[0].masks = vec![RenderMask {
            kind: "rectangle".into(),
            points: vec![],
            position: RenderMaskPoint { x: 0.2, y: 0.5 },
            size: RenderMaskSize {
                width: 0.4,
                height: 1.0,
            },
            rotation_deg: 0.0,
            feather: 0.0,
            expansion: 0.0,
            opacity: 1.0,
            inverted: false,
            keyframes: Some(MaskKeyframes {
                x: vec![keyframe_point(0, 0.2), keyframe_point(2_000_000, 0.8)],
                ..Default::default()
            }),
        }];
        let (args, _) = build_args(&plan, "h264_mf").expect("args");
        let joined = args.join(" ");
        assert!(joined.contains("geq="), "缺少蒙版 geq：{joined}");
        assert!(
            joined.contains("if(lt((min(max((T-"),
            "蒙版关键帧应生成时间表达式：{joined}"
        );
    }

    #[test]
    fn export_mask_keyframes_move_window() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-mask-keyframes");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let red = dir.join("red.png");
        let red_text = red.to_string_lossy().to_string();
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x180:d=1",
                "-frames:v",
                "1",
                &red_text,
            ])
            .status()
            .expect("生成蒙版关键帧图片")
            .success());

        let output = dir.join("mask-keyframes.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan("unused", &output_text);
        plan.duration_us = 2_000_000;
        plan.audio.clear();

        let mut base = plan.layers[0].clone();
        base.kind = "solid".into();
        base.path = None;
        base.color = Some("#000000".into());
        base.start_us = 0;
        base.duration_us = 2_000_000;
        base.label = "黑色底".into();
        base.effects.clear();
        base.transform_keyframes = None;
        base.masks.clear();

        let mut overlay = base.clone();
        overlay.kind = "image".into();
        overlay.path = Some(red_text);
        overlay.color = None;
        overlay.label = "移动蒙版层".into();
        overlay.masks = vec![RenderMask {
            kind: "rectangle".into(),
            points: vec![],
            position: RenderMaskPoint { x: 0.2, y: 0.5 },
            size: RenderMaskSize {
                width: 0.4,
                height: 1.0,
            },
            rotation_deg: 0.0,
            feather: 0.0,
            expansion: 0.0,
            opacity: 1.0,
            inverted: false,
            keyframes: Some(MaskKeyframes {
                x: vec![keyframe_point(0, 0.2), keyframe_point(2_000_000, 0.8)],
                ..Default::default()
            }),
        }];
        plan.layers = vec![base, overlay];

        let state = ExportState::default();
        run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &state, |_| {}).expect("蒙版关键帧导出失败");

        let sample = |seek: &str, x: usize| -> u8 {
            let frame = base_command(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    seek,
                    "-i",
                    &output_text,
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ])
                .output()
                .expect("抽取蒙版关键帧画面");
            assert!(frame.status.success(), "{seek} 抽帧失败");
            assert_eq!(frame.stdout.len(), 320 * 180 * 3, "抽帧尺寸异常");
            frame.stdout[(90 * 320 + x) * 3]
        };

        // 蒙版窗口从左侧移动到右侧，采样点应随之变化。
        assert!(sample("0.1", 64) > 150, "0.1s 蒙版应位于左侧");
        assert!(sample("0.1", 256) < 60, "0.1s 右侧应被裁掉");
        assert!(sample("1.9", 64) < 60, "1.9s 左侧应被裁掉");
        assert!(sample("1.9", 256) > 150, "1.9s 蒙版应移动到右侧");
    }

    #[test]
    fn export_mask_cuts_layer() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-mask");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let red = dir.join("red.png");
        let red_text = red.to_string_lossy().to_string();
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x180:d=1",
                "-frames:v",
                "1",
                &red_text,
            ])
            .status()
            .expect("生成蒙版测试图片")
            .success());

        let output = dir.join("mask.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan("unused", &output_text);
        plan.duration_us = 1_000_000;
        plan.audio.clear();

        let mut base = plan.layers[0].clone();
        base.kind = "solid".into();
        base.path = None;
        base.color = Some("#000000".into());
        base.start_us = 0;
        base.duration_us = 1_000_000;
        base.label = "黑色底".into();
        base.effects.clear();
        base.transform_keyframes = None;
        base.masks.clear();

        let mut overlay = base.clone();
        overlay.kind = "image".into();
        overlay.path = Some(red_text);
        overlay.color = None;
        overlay.label = "左半蒙版层".into();
        overlay.masks = vec![RenderMask {
            kind: "rectangle".into(),
            points: vec![],
            position: RenderMaskPoint { x: 0.25, y: 0.5 },
            size: RenderMaskSize {
                width: 0.5,
                height: 1.0,
            },
            rotation_deg: 0.0,
            feather: 0.0,
            expansion: 0.0,
            opacity: 1.0,
            inverted: false,
            keyframes: None,
        }];
        plan.layers = vec![base, overlay];

        let state = ExportState::default();
        run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &state, |_| {}).expect("蒙版导出失败");

        let frame = base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-ss",
                "0.5",
                "-i",
                &output_text,
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ])
            .output()
            .expect("抽取蒙版画面");
        assert!(frame.status.success(), "蒙版抽帧失败");
        assert_eq!(frame.stdout.len(), 320 * 180 * 3, "蒙版抽帧尺寸异常");
        let pixel = |x: usize| frame.stdout[(90 * 320 + x) * 3];
        assert!(pixel(64) > 150, "蒙版左侧应保留红色，实际 {}", pixel(64));
        assert!(pixel(256) < 60, "蒙版右侧应被裁掉，实际 {}", pixel(256));
    }

    #[test]
    fn export_transform_keyframes_move_and_scale_pip() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-keyframes");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let red = dir.join("red.png");
        let red_text = red.to_string_lossy().to_string();
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x180:d=1",
                "-frames:v",
                "1",
                &red_text,
            ])
            .status()
            .expect("生成画中画图片")
            .success());

        let output = dir.join("keyframes.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan("unused", &output_text);
        plan.duration_us = 2_000_000;
        plan.audio.clear();

        let mut base = plan.layers[0].clone();
        base.kind = "solid".into();
        base.path = None;
        base.color = Some("#000000".into());
        base.start_us = 0;
        base.duration_us = 2_000_000;
        base.label = "黑色底".into();
        base.effects.clear();
        base.transform_keyframes = None;

        let mut pip = base.clone();
        pip.kind = "image".into();
        pip.path = Some(red_text);
        pip.color = None;
        pip.label = "动画画中画".into();
        pip.transform.x = 0.2;
        pip.transform.y = 0.5;
        pip.transform.scale = 0.3;
        pip.transform_keyframes = Some(TransformKeyframes {
            x: vec![keyframe_point(0, 0.2), keyframe_point(2_000_000, 0.8)],
            scale: vec![keyframe_point(0, 0.2), keyframe_point(2_000_000, 0.5)],
            ..Default::default()
        });
        plan.layers = vec![base, pip];

        let state = ExportState::default();
        run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &state, |_| {}).expect("关键帧导出失败");

        let sample = |seek: &str, x: usize| -> u8 {
            let frame = base_command(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    seek,
                    "-i",
                    &output_text,
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ])
                .output()
                .expect("抽取关键帧画面");
            assert!(frame.status.success(), "{seek} 抽帧失败");
            assert_eq!(frame.stdout.len(), 320 * 180 * 3, "抽帧尺寸异常");
            frame.stdout[(90 * 320 + x) * 3]
        };

        assert!(sample("0.1", 64) > 150, "0.1s 画中画应位于左侧");
        assert!(sample("0.1", 256) < 60, "0.1s 右侧不应有画中画");
        assert!(sample("1.9", 64) < 60, "1.9s 左侧不应有画中画");
        assert!(sample("1.9", 256) > 150, "1.9s 画中画应移动到右侧");
    }

    #[test]
    fn export_multilayer_pip_solid_and_image() {
        let ffmpeg = bin("ffmpeg.exe");
        if !ffmpeg.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-multilayer");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let source = dir.join("source.mp4");
        let image = dir.join("layer.png");
        let source_text = source.to_string_lossy().to_string();
        let image_text = image.to_string_lossy().to_string();

        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i",
                "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", "libopenh264",
                "-b:v", "800k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                &source_text,
            ])
            .status()
            .expect("生成测试素材")
            .success());
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                "color=c=red:s=160x90:d=1", "-frames:v", "1", &image_text,
            ])
            .status()
            .expect("生成测试图片")
            .success());

        let output = dir.join("multi.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan(&source_text, &output_text);
        plan.layers.push(RenderLayer {
            kind: "solid".into(),
            path: None,
            color: Some("#00ff00".into()),
            start_us: 500_000,
            duration_us: 1_000_000,
            source_in_us: 0,
            speed_num: 1,
            speed_den: 1,
            fit: "contain".into(),
            transform: Transform {
                x: 0.25,
                y: 0.25,
                scale: 0.4,
                rotation_deg: 0.0,
                opacity: 0.6,
            },
            crop: None,
            label: "纯色层".into(),
            transform_keyframes: None,
            masks: Vec::new(),
            text: None,
            effects: Vec::new(),
            fade_in_us: 0,
            fade_out_us: 0,
            wipe_in_us: 0,
            wipe_out_us: 0,
        });
        plan.layers.push(RenderLayer {
            kind: "image".into(),
            path: Some(image_text),
            color: None,
            start_us: 1_000_000,
            duration_us: 1_000_000,
            source_in_us: 0,
            speed_num: 1,
            speed_den: 1,
            fit: "cover".into(),
            transform: Transform {
                x: 0.75,
                y: 0.75,
                scale: 0.3,
                rotation_deg: 30.0,
                opacity: 0.8,
            },
            crop: Some(Crop {
                left: 0.1,
                right: 0.1,
                top: 0.0,
                bottom: 0.0,
            }),
            label: "图片层".into(),
            transform_keyframes: None,
            masks: Vec::new(),
            text: None,
            effects: Vec::new(),
            fade_in_us: 0,
            fade_out_us: 0,
            wipe_in_us: 0,
            wipe_out_us: 0,
        });

        let state = ExportState::default();
        run_ffmpeg_with(&ffmpeg, &plan, "h264_mf", &state, |_| {}).expect("多层导出失败");
        let metadata = fs::metadata(&output).expect("输出不存在");
        assert!(metadata.len() > 0);
    }

    #[test]
    fn export_real_mp4_with_text_layer() {
        let ffmpeg = bin("ffmpeg.exe");
        let ffprobe = bin("ffprobe.exe");
        if !ffmpeg.is_file() || !ffprobe.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg/ffprobe");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-text");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let source = dir.join("source.mp4");
        let source_text = source.to_string_lossy().to_string();
        assert!(base_command(&ffmpeg)
            .args([
                "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i",
                "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", "libopenh264",
                "-b:v", "800k", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                &source_text,
            ])
            .status()
            .expect("生成测试素材")
            .success());

        let output = dir.join("text.mp4");
        let output_text = output.to_string_lossy().to_string();
        let mut plan = base_plan(&source_text, &output_text);
        plan.layers[0].wipe_out_us = 300_000;
        plan.layers[0].effects = vec![
            RenderEffect {
                effect_type: "brightness".into(),
                params: serde_json::json!({ "value": 1.1 })
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            },
            RenderEffect {
                effect_type: "blur".into(),
                params: serde_json::json!({ "value": 1.0 })
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            },
            RenderEffect {
                effect_type: "temperature".into(),
                params: serde_json::json!({ "value": 7000.0 })
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            },
            RenderEffect {
                effect_type: "contrast".into(),
                params: serde_json::json!({ "value": 1.15 })
                    .as_object()
                    .cloned()
                    .unwrap_or_default(),
            },
        ];
        plan.layers.push(RenderLayer {
            kind: "text".into(),
            path: None,
            color: None,
            start_us: 0,
            duration_us: 2_000_000,
            source_in_us: 0,
            speed_num: 1,
            speed_den: 1,
            fit: "contain".into(),
            transform: Transform {
                x: 0.5,
                y: 0.78,
                scale: 1.0,
                rotation_deg: 0.0,
                opacity: 1.0,
            },
            crop: None,
            label: "中文字幕".into(),
            transform_keyframes: None,
            masks: Vec::new(),
            text: Some(RenderTextSpec {
                content: "阶段二文字导出".into(),
                font_family: "Microsoft YaHei".into(),
                font_size_px: 36.0,
                font_weight: 600,
                color: "#ffffff".into(),
                background_color: None,
                align: "center".into(),
                line_height: 1.3,
                stroke_color: Some("#000000".into()),
                stroke_width_px: 2.0,
                shadow_color: None,
                shadow_offset_px: 0.0,
                animation: None,
            }),
            effects: Vec::new(),
            fade_in_us: 300_000,
            fade_out_us: 300_000,
            wipe_in_us: 300_000,
            wipe_out_us: 0,
        });
        let state = ExportState::default();
        run_ffmpeg_with(&ffmpeg, &plan, "h264_mf", &state, |_| {}).expect("文字层导出失败");
        let probe = base_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name,width,height",
                "-show_entries",
                "format=duration",
                "-of",
                "default=nw=1",
                &output_text,
            ])
            .output()
            .expect("运行 ffprobe");
        let text = String::from_utf8_lossy(&probe.stdout);
        assert!(text.contains("width=320"), "文字层导出宽度异常：{text}");
        assert!(text.contains("height=180"), "文字层导出高度异常：{text}");
        assert!(text.contains("codec_name=h264"), "文字层导出缺少 H.264：{text}");
        assert!(text.contains("codec_name=aac"), "文字层导出缺少 AAC：{text}");
        assert!(fs::metadata(&output).expect("输出不存在").len() > 0);
    }

    #[test]
    fn export_cross_transitions_and_check_middle_frames() {
        let ffmpeg = bin("ffmpeg.exe");
        let ffprobe = bin("ffprobe.exe");
        if !ffmpeg.is_file() || !ffprobe.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg/ffprobe");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-cross-transitions");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");

        for kind in ["dissolve", "wipe"] {
            let output = dir.join(format!("{kind}.mp4"));
            let output_text = output.to_string_lossy().to_string();
            let mut plan = base_plan("unused", &output_text);
            plan.audio.clear();

            let mut first = plan.layers[0].clone();
            first.kind = "solid".into();
            first.path = None;
            first.color = Some("#ff0000".into());
            first.start_us = 0;
            first.duration_us = 1_000_000;
            first.label = "前段红色".into();
            if kind == "dissolve" {
                first.fade_out_us = 400_000;
            } else {
                first.wipe_out_us = 400_000;
            }

            let mut second = first.clone();
            second.color = Some("#0000ff".into());
            second.start_us = 600_000;
            second.duration_us = 1_400_000;
            second.label = "后段蓝色提前铺底".into();
            second.fade_out_us = 0;
            second.wipe_out_us = 0;
            plan.layers = vec![second, first];

            let state = ExportState::default();
            run_ffmpeg_with(&ffmpeg, &plan, "libopenh264", &state, |_| {})
                .expect("交叉转场导出失败");

            let probe = base_command(&ffprobe)
                .args([
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_name",
                    "-of",
                    "default=nw=1",
                    &output_text,
                ])
                .output()
                .expect("运行 ffprobe");
            let metadata = String::from_utf8_lossy(&probe.stdout);
            assert!(metadata.contains("codec_name=h264"), "{kind} 输出缺少 H.264：{metadata}");
            assert!(metadata.contains("codec_name=aac"), "{kind} 输出缺少 AAC：{metadata}");

            let frame = base_command(&ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    "0.8",
                    "-i",
                    &output_text,
                    "-frames:v",
                    "1",
                    "-f",
                    "rawvideo",
                    "-pix_fmt",
                    "rgb24",
                    "pipe:1",
                ])
                .output()
                .expect("抽取转场中间帧");
            assert!(frame.status.success(), "{kind} 抽帧失败");
            assert_eq!(frame.stdout.len(), 320 * 180 * 3, "{kind} 抽帧尺寸异常");
            let pixel = |x: usize, y: usize| {
                let offset = (y * 320 + x) * 3;
                (
                    frame.stdout[offset],
                    frame.stdout[offset + 1],
                    frame.stdout[offset + 2],
                )
            };

            if kind == "dissolve" {
                let (red, green, blue) = pixel(160, 90);
                assert!(
                    (70..=185).contains(&red)
                        && (70..=185).contains(&blue)
                        && green < 70,
                    "溶解中间帧应混合红蓝两色，实际 RGB=({red},{green},{blue})"
                );
            } else {
                let left = pixel(80, 90);
                let right = pixel(240, 90);
                assert!(
                    left.0 > 180 && left.2 < 70,
                    "擦除中间帧左侧应保留前段红色，实际 RGB={left:?}"
                );
                assert!(
                    right.2 > 180 && right.0 < 70,
                    "擦除中间帧右侧应露出后段蓝色，实际 RGB={right:?}"
                );
            }
        }
    }

    #[test]
    fn export_real_mp4_and_probe_it() {
        let ffmpeg = bin("ffmpeg.exe");
        let ffprobe = bin("ffprobe.exe");
        if !ffmpeg.is_file() || !ffprobe.is_file() {
            eprintln!("跳过：resources/bin 下缺少 ffmpeg/ffprobe");
            return;
        }
        let dir = std::env::temp_dir().join("videostudio-media-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试目录");
        let source = dir.join("source.mp4");
        let source_text = source.to_string_lossy().to_string();

        let generated = base_command(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=320x180:rate=25",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:sample_rate=48000",
                "-t",
                "2",
                "-c:v",
                "libopenh264",
                "-b:v",
                "800k",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                &source_text,
            ])
            .status()
            .expect("生成测试素材");
        assert!(generated.success(), "测试素材生成失败");

        let output = dir.join("out.mp4");
        let output_text = output.to_string_lossy().to_string();
        let plan = base_plan(&source_text, &output_text);
        let state = ExportState::default();
        let mut progress_events = 0u32;
        run_ffmpeg_with(&ffmpeg, &plan, "h264_mf", &state, |_| {
            progress_events += 1;
        })
        .expect("真实导出失败");
        assert!(progress_events > 0, "未收到进度事件");
        assert!(output.is_file(), "导出文件不存在");
        assert!(fs::metadata(&output).expect("读取文件信息").len() > 0);

        let probe = base_command(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name",
                "-show_entries",
                "format=duration",
                "-of",
                "default=nw=1",
                &output_text,
            ])
            .output()
            .expect("运行 ffprobe");
        let text = String::from_utf8_lossy(&probe.stdout);
        assert!(text.contains("codec_name=h264"), "输出缺少 H.264：{text}");
        assert!(text.contains("codec_name=aac"), "输出缺少 AAC：{text}");
        let duration_line = text
            .lines()
            .find(|line| line.starts_with("duration="))
            .expect("缺少时长");
        let duration: f64 = duration_line
            .trim_start_matches("duration=")
            .parse()
            .expect("时长解析失败");
        assert!((duration - 2.0).abs() < 0.2, "时长异常：{duration}");
    }
}

