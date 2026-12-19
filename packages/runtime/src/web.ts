/**
 * Web 运行时实现：File System Access API 优先，缺失时降级为 file input / Blob 下载。
 * 降级行为必须在调用处可感知（返回 path: null），不得伪装成"已保存到原路径"。
 */

import type {
  LogEntry,
  PickedMediaFile,
  PickedProjectFile,
  RuntimeAdapter,
  RuntimeCapabilities,
  SaveResult,
} from './types.js';
import { createWebLocalStore } from './settings.js';

interface FileSystemFileHandleLike {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

type PickerAccept = Array<{ description: string; accept: Record<string, string[]> }>;

interface PickerWindow {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: PickerAccept;
    excludeAcceptAllOption?: boolean;
  }) => Promise<FileSystemFileHandleLike[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: PickerAccept;
  }) => Promise<FileSystemFileHandleLike>;
}

const PROJECT_TYPES: PickerAccept = [
  { description: 'VideoStudio 工程', accept: { 'application/json': ['.vsproj'] } },
];

export const MEDIA_ACCEPT =
  '.mp4,.mov,.m4v,.webm,.mkv,.avi,.mp3,.wav,.m4a,.aac,.flac,.ogg,.png,.jpg,.jpeg,.webp,.gif';

function pickerWindow(): PickerWindow {
  return window as unknown as PickerWindow;
}

export function detectCapabilities(): RuntimeCapabilities {
  const w = pickerWindow();
  const scope = globalThis as unknown as { VideoEncoder?: unknown; MediaRecorder?: unknown };
  return {
    fileSystemAccess:
      typeof w.showOpenFilePicker === 'function' && typeof w.showSaveFilePicker === 'function',
    webCodecs: typeof scope.VideoEncoder === 'function',
    mediaRecorder: typeof scope.MediaRecorder === 'function',
    ffmpeg: false,
  };
}

function pickFilesWithInput(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[]): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    document.body.append(input);
    input.click();
  });
}

function downloadBlob(blob: Blob, name: string): SaveResult {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { saved: true, path: null, name };
}

/** 把 File 转为可播放的 Object URL；释放由 RuntimeAdapter.releaseMediaUrl 负责。 */
export function adoptMediaFiles(files: File[]): PickedMediaFile[] {
  return files.map((file) => ({
    name: file.name,
    path: null,
    url: URL.createObjectURL(file),
  }));
}

export function createWebRuntime(): RuntimeAdapter {
  const capabilities = detectCapabilities();
  const local = createWebLocalStore();
  let projectHandle: FileSystemFileHandleLike | null = null;

  return {
    kind: 'web',
    capabilities,
    local,

    async pickProjectFile(): Promise<PickedProjectFile | null> {
      if (capabilities.fileSystemAccess) {
        const [handle] = await pickerWindow().showOpenFilePicker!({
          multiple: false,
          types: PROJECT_TYPES,
        });
        if (!handle) return null;
        projectHandle = handle;
        const file = await handle.getFile();
        return { path: null, name: file.name, text: await file.text() };
      }

      const [file] = await pickFilesWithInput('.vsproj,application/json', false);
      if (!file) return null;
      return { path: null, name: file.name, text: await file.text() };
    },

    async openProjectAt(): Promise<PickedProjectFile | null> {
      // 浏览器无法在无用户手势时读取任意本地路径。
      return null;
    },

    async saveProjectText(text: string, suggestedName: string): Promise<SaveResult> {
      if (capabilities.fileSystemAccess) {
        try {
          if (!projectHandle) {
            projectHandle = await pickerWindow().showSaveFilePicker!({
              suggestedName,
              types: PROJECT_TYPES,
            });
          }
          const writable = await projectHandle.createWritable();
          await writable.write(text);
          await writable.close();
          return { saved: true, path: null, name: projectHandle.name };
        } catch (error) {
          // 用户取消保存不应被当作错误
          if (error instanceof DOMException && error.name === 'AbortError') {
            return { saved: false, path: null, name: suggestedName };
          }
          throw error;
        }
      }

      return downloadBlob(new Blob([text], { type: 'application/json' }), suggestedName);
    },

    async saveProjectTextAs(text: string, suggestedName: string): Promise<SaveResult> {
      projectHandle = null;
      return this.saveProjectText(text, suggestedName);
    },

    async pickMediaFiles(): Promise<PickedMediaFile[]> {
      const files = await pickFilesWithInput(MEDIA_ACCEPT, true);
      return adoptMediaFiles(files);
    },

    adoptMediaFiles,

    async resolveMediaUrl(): Promise<string | null> {
      // 浏览器按路径读文件需要用户授权，统一交给“重新选择素材”处理。
      return null;
    },

    async pickDirectory(): Promise<string | null> {
      // 浏览器无法提供可长期读写的任意目录。
      return null;
    },

    async pickExportPath(): Promise<string | null> {
      return null;
    },

    async probeMedia(): Promise<null> {
      return null;
    },

    async mediaThumbnail(): Promise<null> {
      return null;
    },

    async mediaWaveform(): Promise<null> {
      return null;
    },

    async mediaEncoders(): Promise<null> {
      return null;
    },

    async exportMp4(): Promise<never> {
      throw new Error('浏览器端不支持 FFmpeg MP4 导出，请使用桌面端');
    },

    async cancelMp4Export(): Promise<void> {
      // Web 端没有 FFmpeg 进程可取消。
    },

    async saveExportFile(blob: Blob, suggestedName: string): Promise<SaveResult> {
      return downloadBlob(blob, suggestedName);
    },

    releaseMediaUrl(url: string): void {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    },

    log(entry: LogEntry): void {
      const payload = { scope: entry.scope, ...entry.detail };
      const line = `[${entry.scope}] ${entry.message}`;
      if (entry.level === 'error') console.error(line, payload);
      else if (entry.level === 'warn') console.warn(line, payload);
      else console.log(line, payload);
      void local.appendLog(entry).catch(() => undefined);
    },
  };
}
