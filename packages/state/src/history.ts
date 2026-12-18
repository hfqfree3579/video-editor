/**
 * 撤销 / 重做历史。
 * 纯函数实现，不依赖 store，便于单测。
 *
 * 事务组：同一次拖动等连续操作共享 groupId，在时间窗内合并为**一条**历史记录，
 * 但内部保留全部命令，撤销时按逆序逐条回滚，避免"只回滚第一步"的错误。
 */

import type { Command, ProjectDoc } from '@videostudio/core';

export interface HistoryEntry {
  commands: Command[];
  groupId?: string;
  at: number;
}

export interface History {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

export const HISTORY_LIMIT = 200;
export const COALESCE_WINDOW_MS = 600;

export interface ApplyOptions {
  groupId?: string;
  now?: number;
}

export interface ApplyResult {
  doc: ProjectDoc;
  history: History;
}

export function emptyHistory(): History {
  return { undo: [], redo: [] };
}

export function applyCommand(
  doc: ProjectDoc,
  history: History,
  command: Command,
  options: ApplyOptions = {},
): ApplyResult {
  const now = options.now ?? Date.now();
  const nextDoc = command.apply(doc);
  const last = history.undo[history.undo.length - 1];

  if (
    options.groupId !== undefined &&
    last !== undefined &&
    last.groupId === options.groupId &&
    now - last.at <= COALESCE_WINDOW_MS
  ) {
    const mergedEntry: HistoryEntry = {
      ...last,
      commands: [...last.commands, command],
      at: now,
    };
    return {
      doc: nextDoc,
      history: { undo: [...history.undo.slice(0, -1), mergedEntry], redo: [] },
    };
  }

  const entry: HistoryEntry = { commands: [command], groupId: options.groupId, at: now };
  const undoStack = [...history.undo, entry];
  if (undoStack.length > HISTORY_LIMIT) {
    undoStack.splice(0, undoStack.length - HISTORY_LIMIT);
  }
  return { doc: nextDoc, history: { undo: undoStack, redo: [] } };
}

export function undo(history: History, doc: ProjectDoc): ApplyResult | null {
  const entry = history.undo[history.undo.length - 1];
  if (!entry) return null;

  const reverted = entry.commands
    .slice()
    .reverse()
    .reduce<ProjectDoc>((current, command) => command.revert(current), doc);

  return {
    doc: reverted,
    history: {
      undo: history.undo.slice(0, -1),
      redo: [...history.redo, entry],
    },
  };
}

export function redo(history: History, doc: ProjectDoc): ApplyResult | null {
  const entry = history.redo[history.redo.length - 1];
  if (!entry) return null;

  const reapplied = entry.commands.reduce<ProjectDoc>(
    (current, command) => command.apply(current),
    doc,
  );

  return {
    doc: reapplied,
    history: {
      undo: [...history.undo, entry],
      redo: history.redo.slice(0, -1),
    },
  };
}

export function canUndo(history: History): boolean {
  return history.undo.length > 0;
}

export function canRedo(history: History): boolean {
  return history.redo.length > 0;
}
