/**
 * 工程文件读写：字符串 ⇄ ProjectDoc。
 * 读取流程：JSON 解析 → kind 判别 → 版本迁移 → 全量校验。
 */

import { migrateToCurrent } from './migrations.js';
import { PROJECT_FILE_KIND, APP_VERSION, type ProjectDoc } from './project.js';
import { validateProject, type ValidationIssue } from './validate.js';

export type ParseProjectResult =
  { ok: true; doc: ProjectDoc; appliedMigrations: number[] } | { ok: false; issues: ValidationIssue[] };

export function parseProject(text: string): ParseProjectResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      issues: [{ path: '$', message: `工程文件不是合法 JSON：${(error as Error).message}` }],
    };
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, issues: [{ path: '$', message: '工程文件根节点必须是对象' }] };
  }

  const record = raw as Record<string, unknown>;
  if (record.kind !== PROJECT_FILE_KIND) {
    return {
      ok: false,
      issues: [
        { path: 'kind', message: `不是 VideoStudio 工程文件（kind=${JSON.stringify(record.kind)}）` },
      ],
    };
  }

  let migrated: ReturnType<typeof migrateToCurrent>;
  try {
    migrated = migrateToCurrent(record);
  } catch (error) {
    return { ok: false, issues: [{ path: 'schemaVersion', message: (error as Error).message }] };
  }

  const issues = validateProject(migrated.doc);
  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    doc: migrated.doc as unknown as ProjectDoc,
    appliedMigrations: migrated.applied,
  };
}

/** 写入工程文件时刷新 updatedAt 与 appVersion，其余字段原样输出。 */
export function serializeProject(doc: ProjectDoc): string {
  const payload: ProjectDoc = {
    ...doc,
    appVersion: APP_VERSION,
    updatedAt: new Date().toISOString(),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** 内容哈希（用于“草稿是否比工程文件新”的比较，避免误判覆盖）。 */
export function projectContentFingerprint(doc: ProjectDoc): string {
  const rest: Record<string, unknown> = { ...doc };
  delete rest.updatedAt;
  return JSON.stringify(rest);
}
