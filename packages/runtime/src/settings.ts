/**
 * 本地设置 / 缓存 / 模型目录的运行时契约与 Web 实现。
 * 桌面端由 Rust 命令提供同名能力（见 apps/desktop/src-tauri/src/lib.rs）。
 */

import type { LogEntry, LogLevel } from './types.js';

export type PreviewQuality = 'full' | 'half' | 'quarter';

/** 本地设置：目录为空字符串表示使用运行时默认目录。 */
export interface AppSettings {
  cacheDir: string;
  modelDir: string;
  recoveryDir: string;
  backupDir: string;
  backupCount: number;
  autosaveIntervalMs: number;
  previewQuality: PreviewQuality;
  logLevel: LogLevel;
  /** 最近打开的工程路径（桌面端为绝对路径；Web 端为空）。 */
  recentProjects: string[];
}

export interface DefaultDirectories {
  dataDir: string;
  configDir: string;
  cacheDir: string;
  modelDir: string;
  recoveryDir: string;
  backupDir: string;
  logDir: string;
}

export interface RecoveryRecord {
  savedAt: string;
  text: string;
}

export interface BackupResult {
  supported: boolean;
  path: string | null;
  pruned: number;
  reason: string | null;
}

export interface ModelEntry {
  id: string;
  path: string;
  sizeBytes: number;
  /** 是否找到 model.json 元数据文件。 */
  hasMetadata: boolean;
}

export interface LocalStore {
  readonly kind: 'desktop' | 'web';
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<AppSettings>;
  defaultDirectories(): Promise<DefaultDirectories>;
  writeRecovery(text: string, savedAt: string): Promise<void>;
  readRecovery(): Promise<RecoveryRecord | null>;
  clearRecovery(): Promise<void>;
  writeBackup(text: string, sourceName: string): Promise<BackupResult>;
  clearCache(): Promise<number>;
  listModels(): Promise<ModelEntry[]>;
  appendLog(entry: LogEntry): Promise<void>;
}

export const SETTINGS_LIMITS = {
  backupCount: { min: 1, max: 20 },
  autosaveIntervalMs: { min: 1_000, max: 120_000 },
  recentProjects: 10,
} as const;

const SETTINGS_KEY = 'videostudio:settings';
const RECOVERY_KEY = 'videostudio:recovery';
const LOG_KEY = 'videostudio:log-lines';

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function defaultSettings(): AppSettings {
  return {
    cacheDir: '',
    modelDir: '',
    recoveryDir: '',
    backupDir: '',
    backupCount: 3,
    autosaveIntervalMs: 2_000,
    previewQuality: 'full',
    logLevel: 'info',
    recentProjects: [],
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 把任意来源的设置收敛到合法范围，避免坏配置导致启动失败。 */
export function normalizeSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaultSettings();
  if (!raw) return base;
  const previewQuality: PreviewQuality = ['full', 'half', 'quarter'].includes(String(raw.previewQuality))
    ? (raw.previewQuality as PreviewQuality)
    : base.previewQuality;
  const logLevel: LogLevel = ['debug', 'info', 'warn', 'error'].includes(String(raw.logLevel))
    ? (raw.logLevel as LogLevel)
    : base.logLevel;
  return {
    cacheDir: typeof raw.cacheDir === 'string' ? raw.cacheDir : '',
    modelDir: typeof raw.modelDir === 'string' ? raw.modelDir : '',
    recoveryDir: typeof raw.recoveryDir === 'string' ? raw.recoveryDir : '',
    backupDir: typeof raw.backupDir === 'string' ? raw.backupDir : '',
    backupCount: clampNumber(
      raw.backupCount,
      SETTINGS_LIMITS.backupCount.min,
      SETTINGS_LIMITS.backupCount.max,
      base.backupCount,
    ),
    autosaveIntervalMs: clampNumber(
      raw.autosaveIntervalMs,
      SETTINGS_LIMITS.autosaveIntervalMs.min,
      SETTINGS_LIMITS.autosaveIntervalMs.max,
      base.autosaveIntervalMs,
    ),
    previewQuality,
    logLevel,
    recentProjects: Array.isArray(raw.recentProjects)
      ? raw.recentProjects.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

/** 把路径加入最近项目列表（去重、限制数量、最新在前）。 */
export function withRecentProject(current: string[], path: string): string[] {
  const trimmed = path.trim();
  if (trimmed === '') return current;
  return [trimmed, ...current.filter((item) => item !== trimmed)].slice(
    0,
    SETTINGS_LIMITS.recentProjects,
  );
}

export function shouldLog(threshold: LogLevel, level: LogLevel): boolean {
  return LOG_LEVEL_WEIGHT[level] >= LOG_LEVEL_WEIGHT[threshold];
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Web 实现的本地存储：
 * - 设置与自动保存恢复写入 localStorage（真实持久化）；
 * - 工程备份与缓存清理需要桌面文件系统，返回 supported: false 而不是伪装成功。
 */
export function createWebLocalStore(storage: Storage | null = safeStorage()): LocalStore {
  const readSettings = (): AppSettings => {
    if (!storage) return defaultSettings();
    try {
      const raw = storage.getItem(SETTINGS_KEY);
      return normalizeSettings(raw ? (JSON.parse(raw) as Partial<AppSettings>) : null);
    } catch {
      return defaultSettings();
    }
  };

  return {
    kind: 'web',

    async loadSettings() {
      return readSettings();
    },

    async saveSettings(settings) {
      const normalized = normalizeSettings(settings);
      storage?.setItem(SETTINGS_KEY, JSON.stringify(normalized));
      return normalized;
    },

    async defaultDirectories() {
      return {
        dataDir: '（浏览器无本地数据目录）',
        configDir: '（浏览器无本地配置目录）',
        cacheDir: '（浏览器缓存由浏览器管理）',
        modelDir: '（浏览器无模型目录）',
        recoveryDir: 'localStorage',
        backupDir: '（浏览器不支持工程备份）',
        logDir: '（浏览器仅输出控制台日志）',
      };
    },

    async writeRecovery(text, savedAt) {
      storage?.setItem(RECOVERY_KEY, JSON.stringify({ savedAt, text }));
    },

    async readRecovery() {
      if (!storage) return null;
      try {
        const raw = storage.getItem(RECOVERY_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { savedAt?: unknown; text?: unknown };
        if (typeof parsed.text !== 'string' || typeof parsed.savedAt !== 'string') return null;
        return { savedAt: parsed.savedAt, text: parsed.text };
      } catch {
        return null;
      }
    },

    async clearRecovery() {
      storage?.removeItem(RECOVERY_KEY);
    },

    async writeBackup() {
      return {
        supported: false,
        path: null,
        pruned: 0,
        reason: '浏览器运行时不支持工程备份，请在桌面端使用',
      };
    },

    async clearCache() {
      return 0;
    },

    async listModels() {
      return [];
    },

    async appendLog(entry) {
      if (!storage) return;
      if (!shouldLog(readSettings().logLevel, entry.level)) return;
      try {
        const raw = storage.getItem(LOG_KEY);
        const lines = raw ? (JSON.parse(raw) as unknown[]) : [];
        lines.push({ at: new Date().toISOString(), ...entry });
        storage.setItem(LOG_KEY, JSON.stringify(lines.slice(-200)));
      } catch {
        // 日志写入失败不得影响主流程
      }
    },
  };
}
