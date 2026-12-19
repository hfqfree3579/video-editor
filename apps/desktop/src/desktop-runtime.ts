import { Channel, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, readTextFile, writeFile } from '@tauri-apps/plugin-fs';
import {
  detectCapabilities,
  mimeTypeForFile,
  type AppSettings,
  type BackupResult,
  type DefaultDirectories,
  type EncoderInfo,
  type ExportProgressEvent,
  type LocalStore,
  type LogEntry,
  type MediaProbeResult,
  type ModelEntry,
  type Mp4ExportResult,
  type PickedMediaFile,
  type PickedProjectFile,
  type RecoveryRecord,
  type RenderPlan,
  type RuntimeAdapter,
  type SaveResult,
} from '@videostudio/runtime';
import { adoptMediaFiles } from '@videostudio/runtime';

/** Tauri 文件对话框返回的路径可能是绝对路径；这里只做展示用截取。 */
function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

const PROJECT_FILTERS = [{ name: 'VideoStudio 工程', extensions: ['vsproj', 'json'] }];
const MEDIA_FILTERS = [
  {
    name: '媒体文件',
    extensions: [
      'mp4',
      'mov',
      'm4v',
      'webm',
      'mkv',
      'avi',
      'mp3',
      'wav',
      'm4a',
      'aac',
      'flac',
      'ogg',
      'png',
      'jpg',
      'jpeg',
      'webp',
      'gif',
    ],
  },
];

/**
 * 桌面端本地存储：设置、恢复文件、备份、缓存与模型目录全部由 Rust 命令完成。
 * 前端不直接拼接路径，也不做任何“假装成功”的降级。
 */
function createDesktopLocalStore(): LocalStore {
  return {
    kind: 'desktop',

    async loadSettings() {
      return invoke<AppSettings>('settings_load');
    },

    async saveSettings(settings) {
      return invoke<AppSettings>('settings_save', { settings });
    },

    async defaultDirectories() {
      return invoke<DefaultDirectories>('default_directories');
    },

    async writeRecovery(text, savedAt) {
      await invoke('recovery_write', { text, savedAt });
    },

    async readRecovery() {
      return invoke<RecoveryRecord | null>('recovery_read');
    },

    async clearRecovery() {
      await invoke('recovery_clear');
    },

    async writeBackup(text, sourceName) {
      return invoke<BackupResult>('backup_write', { text, sourceName });
    },

    async clearCache() {
      return invoke<number>('cache_clear');
    },

    async listModels() {
      return invoke<ModelEntry[]>('models_list');
    },

    async appendLog(entry) {
      await invoke('log_append', {
        level: entry.level,
        scope: entry.scope,
        message: entry.message,
        detail: entry.detail ? JSON.stringify(entry.detail) : null,
      });
    },
  };
}

/**
 * 桌面端运行时：文件对话框走 Tauri 官方 dialog/fs 插件；
 * 设置/恢复/备份/日志走 Rust 命令；媒体文件读取为 Blob 后再交给 HTMLMediaElement。
 */
export function createDesktopRuntime(): RuntimeAdapter {
  const capabilities = { ...detectCapabilities(), ffmpeg: true, fileSystemAccess: true };
  const local = createDesktopLocalStore();
  let projectPath: string | null = null;

  const writeLog = (entry: LogEntry): void => {
    const line = `[${entry.scope}] ${entry.message}`;
    if (entry.level === 'error') console.error(line, entry.detail ?? {});
    else if (entry.level === 'warn') console.warn(line, entry.detail ?? {});
    else console.log(line, entry.detail ?? {});
    void local.appendLog(entry).catch(() => undefined);
  };

  return {
    kind: 'desktop',
    capabilities,
    local,

    async pickProjectFile(): Promise<PickedProjectFile | null> {
      const selected = await open({ multiple: false, directory: false, filters: PROJECT_FILTERS });
      if (typeof selected !== 'string') return null;
      const text = await readTextFile(selected);
      projectPath = selected;
      return { path: selected, name: baseName(selected), text };
    },

    async openProjectAt(path: string): Promise<PickedProjectFile | null> {
      const text = await readTextFile(path);
      projectPath = path;
      return { path, name: baseName(path), text };
    },

    async saveProjectText(text: string, suggestedName: string): Promise<SaveResult> {
      let target = projectPath;
      if (!target) {
        const selected = await save({ defaultPath: suggestedName, filters: PROJECT_FILTERS });
        if (typeof selected !== 'string') {
          return { saved: false, path: null, name: suggestedName };
        }
        target = selected;
      }
      await invoke('project_write_atomic', { path: target, text });
      projectPath = target;
      return { saved: true, path: target, name: baseName(target) };
    },

    async saveProjectTextAs(text: string, suggestedName: string): Promise<SaveResult> {
      const selected = await save({ defaultPath: suggestedName, filters: PROJECT_FILTERS });
      if (typeof selected !== 'string') {
        return { saved: false, path: null, name: suggestedName };
      }
      await invoke('project_write_atomic', { path: selected, text });
      projectPath = selected;
      return { saved: true, path: selected, name: baseName(selected) };
    },

    async pickMediaFiles(): Promise<PickedMediaFile[]> {
      const selected = await open({ multiple: true, directory: false, filters: MEDIA_FILTERS });
      const paths = Array.isArray(selected) ? selected : typeof selected === 'string' ? [selected] : [];
      const files: PickedMediaFile[] = [];
      for (const path of paths) {
        const name = baseName(path);
        const bytes = await readFile(path);
        const blob = new Blob([bytes], { type: mimeTypeForFile(name) });
        const probe = await invoke<MediaProbeResult>('media_probe', { path }).catch(() => null);
        files.push({ name, path, url: URL.createObjectURL(blob), probe });
      }
      return files;
    },

    adoptMediaFiles,

    async resolveMediaUrl(path: string): Promise<string | null> {
      try {
        const bytes = await readFile(path);
        const blob = new Blob([bytes], { type: mimeTypeForFile(baseName(path)) });
        return URL.createObjectURL(blob);
      } catch {
        // 文件被移动、删除或无权限时返回 null，由界面标记为缺失素材。
        return null;
      }
    },

    async pickDirectory(title: string): Promise<string | null> {
      const selected = await open({ directory: true, multiple: false, title });
      return typeof selected === 'string' ? selected : null;
    },

    async pickExportPath(suggestedName: string): Promise<string | null> {
      const selected = await save({
        defaultPath: suggestedName,
        filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
      });
      return typeof selected === 'string' ? selected : null;
    },

    async probeMedia(path: string): Promise<MediaProbeResult | null> {
      return invoke<MediaProbeResult>('media_probe', { path });
    },

    async mediaThumbnail(path: string, atUs: number, width: number): Promise<string | null> {
      return invoke<string>('media_thumbnail', { path, atUs, width });
    },

    async mediaWaveform(path: string, buckets: number): Promise<number[] | null> {
      return invoke<number[]>('media_waveform', { path, buckets });
    },

    async mediaEncoders(): Promise<EncoderInfo | null> {
      return invoke<EncoderInfo>('media_encoders');
    },

    async exportMp4(
      plan: RenderPlan,
      onProgress: (event: ExportProgressEvent) => void,
    ): Promise<Mp4ExportResult> {
      const channel = new Channel<ExportProgressEvent>();
      channel.onmessage = onProgress;
      return invoke<Mp4ExportResult>('export_mp4', { job: plan, onEvent: channel });
    },

    async cancelMp4Export(): Promise<void> {
      await invoke('export_cancel');
    },

    async saveExportFile(blob: Blob, suggestedName: string): Promise<SaveResult> {
      const extension = suggestedName.includes('.') ? suggestedName.split('.').pop()! : 'webm';
      const selected = await save({
        defaultPath: suggestedName,
        filters: [{ name: extension === 'srt' ? 'SRT 字幕' : '视频文件', extensions: [extension] }],
      });
      if (typeof selected !== 'string') {
        return { saved: false, path: null, name: suggestedName };
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await writeFile(selected, bytes);
      return { saved: true, path: selected, name: baseName(selected) };
    },

    releaseMediaUrl(url: string): void {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    },

    log: writeLog,
  };
}
