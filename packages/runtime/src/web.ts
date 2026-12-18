/**
 * Web 运行时实现：File System Access API 优先，缺失时降级为 file input / Blob 下载。
 * 降级行为必须在调用处可感知（返回 path: null），不得伪装成"已保存到原路径"。
 */

import type {
  LogEntry,
  PickedProjectFile,
  RuntimeAdapter,
  RuntimeCapabilities,
  SaveResult,
} from './types.js';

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
  };
}

function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.vsproj,application/json';
    input.style.display = 'none';
    let settled = false;
    const finish = (file: File | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => finish(null));
    document.body.append(input);
    input.click();
  });
}

function downloadText(text: string, name: string): SaveResult {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return { saved: true, path: null, name };
}

export function createWebRuntime(): RuntimeAdapter {
  const capabilities = detectCapabilities();

  return {
    kind: 'web',
    capabilities,

    async pickProjectFile(): Promise<PickedProjectFile | null> {
      if (capabilities.fileSystemAccess) {
        const [handle] = await pickerWindow().showOpenFilePicker!({
          multiple: false,
          types: PROJECT_TYPES,
        });
        if (!handle) return null;
        const file = await handle.getFile();
        return { path: null, name: file.name, text: await file.text() };
      }

      const file = await pickWithInput();
      if (!file) return null;
      return { path: null, name: file.name, text: await file.text() };
    },

    async saveProjectText(text: string, suggestedName: string): Promise<SaveResult> {
      if (capabilities.fileSystemAccess) {
        try {
          const handle = await pickerWindow().showSaveFilePicker!({
            suggestedName,
            types: PROJECT_TYPES,
          });
          const writable = await handle.createWritable();
          await writable.write(text);
          await writable.close();
          return { saved: true, path: null, name: handle.name };
        } catch (error) {
          // 用户取消保存不应被当作错误
          if (error instanceof DOMException && error.name === 'AbortError') {
            return { saved: false, path: null, name: suggestedName };
          }
          throw error;
        }
      }

      return downloadText(text, suggestedName);
    },

    log(entry: LogEntry): void {
      const payload = { scope: entry.scope, ...entry.detail };
      const line = `[${entry.scope}] ${entry.message}`;
      if (entry.level === 'error') console.error(line, payload);
      else if (entry.level === 'warn') console.warn(line, payload);
      else console.log(line, payload);
    },
  };
}
