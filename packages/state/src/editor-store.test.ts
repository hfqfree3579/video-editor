import { describe, expect, it } from 'vitest';
import { addTrackCommand, createProject } from '@videostudio/core';
import { createEditorStore } from './editor-store.js';

describe('编辑器状态', () => {
  it('设置播放头时按时间线总时长裁剪', () => {
    const doc = createProject();
    const store = createEditorStore(doc);
    store.getState().setPlayhead(9_999_999);
    expect(store.getState().playheadUs).toBe(0);
    store.getState().setPlayhead(-100);
    expect(store.getState().playheadUs).toBe(0);
  });

  it('切换模式不改变文档、播放头、选中与缩放', () => {
    const store = createEditorStore(createProject());
    const before = store.getState();
    before.dispatch(addTrackCommand('video'));
    before.select({ trackId: 'trk_x', clipId: 'clp_x' });
    before.setZoom(120);
    before.setPlayhead(0);

    const snapshot = store.getState();
    store.getState().setMode('pro');
    const after = store.getState();

    expect(after.mode).toBe('pro');
    expect(after.doc).toEqual(snapshot.doc);
    expect(after.selection).toEqual(snapshot.selection);
    expect(after.playheadUs).toBe(snapshot.playheadUs);
    expect(after.zoom).toBe(snapshot.zoom);
    expect(after.history.undo).toHaveLength(snapshot.history.undo.length);
  });

  it('撤销与重做通过 store 正确反映到文档', () => {
    const doc = createProject();
    const store = createEditorStore(doc);
    const trackCount = doc.tracks.length;

    store.getState().dispatch(addTrackCommand('video'));
    expect(store.getState().doc.tracks).toHaveLength(trackCount + 1);

    store.getState().undo();
    expect(store.getState().doc.tracks).toHaveLength(trackCount);

    store.getState().redo();
    expect(store.getState().doc.tracks).toHaveLength(trackCount + 1);
  });

  it('缩放被限制在 5~600 之间', () => {
    const store = createEditorStore(createProject());
    store.getState().setZoom(1);
    expect(store.getState().zoom).toBe(5);
    store.getState().setZoom(10_000);
    expect(store.getState().zoom).toBe(600);
  });
});
