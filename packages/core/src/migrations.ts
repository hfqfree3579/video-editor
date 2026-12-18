/**
 * 工程格式版本迁移。
 * 迁移函数按“源版本 → 源版本 + 1”注册，逐级执行。
 * 规则见 docs/project-format.md 第 9 节。
 */

import { SCHEMA_VERSION } from './project.js';

export type RawProject = Record<string, unknown>;
export type Migration = (doc: RawProject) => RawProject;

const registry = new Map<number, Migration>();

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

/** 仅供测试使用：清空注册表。 */
export function __resetMigrationsForTest(): void {
  registry.clear();
}
