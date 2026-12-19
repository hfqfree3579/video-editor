import { describe, expect, it } from 'vitest';
import { addTrackCommand, activeSequence, createProject, renameProjectCommand } from '@videostudio/core';
import { COALESCE_WINDOW_MS, HISTORY_LIMIT, applyCommand, emptyHistory, redo, undo } from './history.js';

describe('命令历史', () => {
  it('执行后可撤销回原始文档', () => {
    const doc = createProject();
    const applied = applyCommand(doc, emptyHistory(), addTrackCommand('video'), { now: 1 });
    expect(applied.history.undo).toHaveLength(1);
    const undone = undo(applied.history, applied.doc);
    expect(undone).not.toBeNull();
    expect(undone!.doc).toEqual(doc);
    expect(undone!.history.redo).toHaveLength(1);
  });

  it('撤销后可重做，且文档恢复', () => {
    const doc = createProject();
    const step1 = applyCommand(doc, emptyHistory(), addTrackCommand('audio'), { now: 1 });
    const step2 = undo(step1.history, step1.doc)!;
    const step3 = redo(step2.history, step2.doc)!;
    expect(step3.doc).toEqual(step1.doc);
    expect(step3.history.undo).toHaveLength(1);
    expect(step3.history.redo).toHaveLength(0);
  });

  it('同一事务组在时间窗内合并为一条记录', () => {
    const doc = createProject();
    let state = applyCommand(doc, emptyHistory(), addTrackCommand('video'), {
      groupId: 'drag-1',
      now: 1000,
    });
    state = applyCommand(state.doc, state.history, addTrackCommand('video'), {
      groupId: 'drag-1',
      now: 1000 + COALESCE_WINDOW_MS - 1,
    });
    expect(state.history.undo).toHaveLength(1);
    expect(state.history.undo[0]?.commands).toHaveLength(2);
    const undone = undo(state.history, state.doc)!;
    expect(activeSequence(undone.doc).tracks).toHaveLength(activeSequence(doc).tracks.length);
  });

  it('超出时间窗不再合并', () => {
    const doc = createProject();
    let state = applyCommand(doc, emptyHistory(), addTrackCommand('video'), {
      groupId: 'drag-1',
      now: 1000,
    });
    state = applyCommand(state.doc, state.history, addTrackCommand('video'), {
      groupId: 'drag-1',
      now: 1000 + COALESCE_WINDOW_MS + 1,
    });
    expect(state.history.undo).toHaveLength(2);
  });

  it('新命令会清空重做栈', () => {
    const doc = createProject();
    const step1 = applyCommand(doc, emptyHistory(), addTrackCommand('video'), { now: 1 });
    const step2 = undo(step1.history, step1.doc)!;
    expect(step2.history.redo).toHaveLength(1);
    const step3 = applyCommand(step2.doc, step2.history, renameProjectCommand('未命名项目', '新项目'), {
      now: 2,
    });
    expect(step3.history.redo).toHaveLength(0);
    expect(step3.doc.name).toBe('新项目');
  });

  it('历史条目超过上限时淘汰最旧记录', () => {
    let doc = createProject();
    let history = emptyHistory();
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) {
      const state = applyCommand(doc, history, addTrackCommand('video'), { now: i + 1 });
      doc = state.doc;
      history = state.history;
    }
    expect(history.undo).toHaveLength(HISTORY_LIMIT);
  });

  it('空历史时撤销/重做返回 null', () => {
    const doc = createProject();
    expect(undo(emptyHistory(), doc)).toBeNull();
    expect(redo(emptyHistory(), doc)).toBeNull();
  });
});
