/**
 * 运行时能力适配契约（见 docs/ARCHITECTURE.md ADR-10）。
 * Web 与 Desktop 的差异只允许出现在本接口的实现里，核心与 UI 不得做平台分支。
 */

import type { LocalStore } from './settings.js';
import type {
  EncoderInfo,
  ExportProgressEvent,
  MediaProbeResult,
  Mp4ExportResult,
  RenderPlan,
} from './media.js';

export type RuntimeKind = 'web' | 'desktop';

export interface RuntimeCapabilities {
  /** 是否支持 File System Access API（可直接读写用户选择的文件）。 */
  fileSystemAccess: boolean;
  /** 是否支持 WebCodecs（Web 端 MP4 导出的前提）。 */
  webCodecs: boolean;
  /** 是否支持 MediaRecorder（Web 端降级导出）。 */
  mediaRecorder: boolean;
  /** 是否具备 FFmpeg/ffprobe 本地媒体后端（仅桌面端）。 */
  ffmpeg: boolean;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  scope: string;
  message: string;
  detail?: Record<string, unknown>;
}

export interface PickedProjectFile {
  /** 桌面端返回绝对路径；浏览器无法获得真实路径时为 null。 */
  path: string | null;
  name: string;
  text: string;
}

export interface PickedMediaFile {
  name: string;
  /** 桌面端返回绝对路径；浏览器无法获得真实路径时为 null。 */
  path: string | null;
  /** 可直接喂给 video/audio/img 的 URL（blob: 或 asset:），由运行时负责释放。 */
  url: string;
  /** 桌面端由 ffprobe 返回的真实元数据；浏览器为 null。 */
  probe?: MediaProbeResult | null;
}

export interface SaveResult {
  saved: boolean;
  path: string | null;
  name: string;
}

export interface RuntimeAdapter {
  readonly kind: RuntimeKind;
  readonly capabilities: RuntimeCapabilities;
  /** 本地设置 / 缓存 / 模型目录 / 恢复与备份。 */
  readonly local: LocalStore;
  /** 选择并读取工程文件；用户取消返回 null。 */
  pickProjectFile(): Promise<PickedProjectFile | null>;
  /** 直接读取指定路径的工程文件（最近项目）；不可用时返回 null。 */
  openProjectAt(path: string): Promise<PickedProjectFile | null>;
  /** 保存工程文本；浏览器降级为下载。 */
  saveProjectText(text: string, suggestedName: string): Promise<SaveResult>;
  /** 另存为：强制弹出保存对话框并更新后续保存目标。 */
  saveProjectTextAs(text: string, suggestedName: string): Promise<SaveResult>;
  /** 选择媒体文件；用户取消返回空数组。 */
  pickMediaFiles(): Promise<PickedMediaFile[]>;
  /** 接收拖放的文件（浏览器与 WebView 均提供 File 对象）。 */
  adoptMediaFiles(files: File[]): PickedMediaFile[];
  /** 按工程中已保存的素材路径重新读取文件并生成可播放 URL；不支持或读取失败返回 null。 */
  resolveMediaUrl(path: string): Promise<string | null>;
  /** 选择目录（设置中的缓存/模型/备份目录）；不可用时返回 null。 */
  pickDirectory(title: string): Promise<string | null>;
  /** 选择 MP4 导出目标路径；不可用时返回 null。 */
  pickExportPath(suggestedName: string): Promise<string | null>;
  /** ffprobe 探测；不可用时返回 null。 */
  probeMedia(path: string): Promise<MediaProbeResult | null>;
  /** 真实帧缩略图（data URL）；不可用时返回 null。 */
  mediaThumbnail(path: string, atUs: number, width: number): Promise<string | null>;
  /** 真实音频峰值（0~1）；不可用时返回 null。 */
  mediaWaveform(path: string, buckets: number): Promise<number[] | null>;
  /** FFmpeg 编码器能力；不可用时返回 null。 */
  mediaEncoders(): Promise<EncoderInfo | null>;
  /** 用 FFmpeg 导出 MP4；Web 端必须抛出可读错误。 */
  exportMp4(
    plan: RenderPlan,
    onProgress: (event: ExportProgressEvent) => void,
  ): Promise<Mp4ExportResult>;
  /** 取消正在进行的 MP4 导出。 */
  cancelMp4Export(): Promise<void>;
  /** 保存导出产物（桌面端原生保存对话框，Web 端下载）。 */
  saveExportFile(blob: Blob, suggestedName: string): Promise<SaveResult>;
  /** 释放素材 URL；桌面端可空实现。 */
  releaseMediaUrl(url: string): void;
  /** 结构化日志：桌面端落盘，Web 端输出到控制台。 */
  log(entry: LogEntry): void;
}
