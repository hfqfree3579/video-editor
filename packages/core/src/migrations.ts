/**
 * 工程格式版本迁移。
 * 迁移函数按“源版本 → 源版本 + 1”注册，逐级执行（见 docs/PROJECT_MODEL.md §5）。
 * 约束：纯函数、只读输入、不写文件；迁移失败由调用方保留原文件并提示。
 */

import { newId } from './ids.js';
import { SCHEMA_VERSION } from './project.js';

export type RawProject = Record<string, unknown>;
export type Migration = (doc: RawProject) => RawProject;

const registry = new Map<number, Migration>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOr(value: unknown, fallback: Record<string, unknown>): Record<string, unknown> {
  return isRecord(value) ? value : fallback;
}

function arrayOr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** 补齐缺失字段，已有值保持不变（未知字段也原样保留）。 */
function withDefaults(
  source: Record<string, unknown>,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...source };
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in result)) result[key] = value;
  }
  return result;
}

function migrateClip(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return withDefaults(value, {
    speedCurve: [],
    crop: null,
    layerOrder: 0,
    subtitle: null,
    masks: [],
    audioAutomation: [],
    aiMask: null,
  });
}

function migrateTrack(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return {
    ...withDefaults(value, { solo: false }),
    clips: arrayOr(value.clips).map(migrateClip),
  };
}

function migrateAsset(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return withDefaults(value, { waveform: null, colorSpace: null, missing: false });
}

function migratePreset(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return withDefaults(value, { encoderPreference: 'auto', subtitlesBurned: false });
}

/** v1 → v2：顶层画布/帧率/音频/轨道移入 sequences[0]，片段与素材补齐新字段。 */
export function migrateV1ToV2(raw: RawProject): RawProject {
  const canvas = recordOr(raw.canvas, {});
  const frameRate = recordOr(raw.frameRate, { num: 30000, den: 1001 });
  const audio = recordOr(raw.audio, { sampleRate: 48_000, channels: 2 });
  const rest: Record<string, unknown> = { ...raw };
  delete rest.canvas;
  delete rest.frameRate;
  delete rest.audio;
  delete rest.tracks;

  const sequence: Record<string, unknown> = {
    id: newId('seq'),
    name: '主序列',
    width: typeof canvas.width === 'number' ? canvas.width : 1920,
    height: typeof canvas.height === 'number' ? canvas.height : 1080,
    frameRate,
    audio,
    backgroundColor: typeof canvas.backgroundColor === 'string' ? canvas.backgroundColor : '#000000',
    tracks: arrayOr(raw.tracks).map(migrateTrack),
    markers: [],
    transitions: [],
  };

  return {
    ...rest,
    schemaVersion: 2,
    sequences: [sequence],
    assets: arrayOr(raw.assets).map(migrateAsset),
    exportPresets: arrayOr(raw.exportPresets).map(migratePreset),
    aiJobs: [],
    settings: { previewQuality: 'full', proxyEnabled: false, subtitleLanguage: 'zh-CN' },
  };
}

const builtIns: ReadonlyArray<{ fromVersion: number; migration: Migration }> = [
  { fromVersion: 1, migration: migrateV1ToV2 },
];

function registerBuiltIns(): void {
  for (const item of builtIns) registry.set(item.fromVersion, item.migration);
}

registerBuiltIns();

export function registerMigration(fromVersion: number, migration: Migration): void {
  if (fromVersion < 1) throw new RangeError('迁移起始版本必须 >= 1');
  if (registry.has(fromVersion)) {
    throw new Error(`版本 ${fromVersion} 的迁移已注册，禁止重复注册`);
  }
  registry.set(fromVersion, migration);
}

export interface MigrationResult {
  doc: RawProject;
  applied: number[];
}

/** 把任意版本的原始文档迁移到当前 schemaVersion。 */
export function migrateToCurrent(raw: RawProject): MigrationResult {
  const startVersion = Number(raw.schemaVersion);
  if (!Number.isInteger(startVersion) || startVersion < 1) {
    throw new Error('工程文件缺少合法的 schemaVersion');
  }
  if (startVersion > SCHEMA_VERSION) {
    throw new Error(`工程版本 ${startVersion} 高于程序支持的 ${SCHEMA_VERSION}`);
  }

  let doc = raw;
  let version = startVersion;
  const applied: number[] = [];

  while (version < SCHEMA_VERSION) {
    const migration = registry.get(version);
    if (!migration) {
      throw new Error(`缺少 v${version} → v${version + 1} 的迁移实现`);
    }
    doc = migration(doc);
    applied.push(version);
    version += 1;
    doc = { ...doc, schemaVersion: version };
  }

  return { doc, applied };
}

/** 仅供测试使用：恢复为内置迁移集合。 */
export function __resetMigrationsForTest(): void {
  registry.clear();
  registerBuiltIns();
}
