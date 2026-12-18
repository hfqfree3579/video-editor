/**
 * 运行时能力适配契约（见 docs/architecture.md ADR-009）。
 * Web 与 Desktop 的差异只允许出现在本接口的实现里，核心与 UI 不得做平台分支。
 */

export type RuntimeKind = 'web' | 'desktop';

export interface RuntimeCapabilities {
  /** 是否支持 File System Access API（可直接读写用户选择的文件）。 */
  fileSystemAccess: boolean;
  /** 是否支持 WebCodecs（Web 端 MP4 导出的前提）。 */
  webCodecs: boolean;
  /** 是否支持 MediaRecorder（Web 端降级导出）。 */
  mediaRecorder: boolean;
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

export interface SaveResult {
  saved: boolean;
  path: string | null;
  name: string;
}

export interface RuntimeAdapter {
  readonly kind: RuntimeKind;
  readonly capabilities: RuntimeCapabilities;
  /** 选择并读取工程文件；用户取消返回 null。 */
  pickProjectFile(): Promise<PickedProjectFile | null>;
  /** 保存工程文本；浏览器降级为下载。 */
  saveProjectText(text: string, suggestedName: string): Promise<SaveResult>;
  /** 结构化日志：桌面端落盘，Web 端输出到控制台。 */
  log(entry: LogEntry): void;
}
