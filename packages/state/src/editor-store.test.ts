import { describe, expect, it } from 'vitest';
import { addTrackCommand, activeSequence, createProject } from '@videostudio/core';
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
    const trackCount = activeSequence(doc).tracks.length;

    store.getState().dispatch(addTrackCommand('video'));
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(trackCount + 1);

    store.getState().undo();
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(trackCount);

    store.getState().redo();
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(trackCount + 1);
  });

  it('缩放被限制在 5~600 之间', () => {
    const store = createEditorStore(createProject());
    store.getState().setZoom(1);
    expect(store.getState().zoom).toBe(5);
    store.getState().setZoom(10_000);
    expect(store.getState().zoom).toBe(600);
  });

  it('loadDoc 重置历史、选中、播放头与播放状态', () => {
    const store = createEditorStore(createProject({ name: '旧工程' }));
    store.getState().dispatch(addTrackCommand('video'));
    store.getState().select({ trackId: 'trk_x', clipId: 'clp_x' });
    store.getState().setPlayhead(0);
    store.getState().setPlaying(true);

    store.getState().loadDoc(createProject({ name: '新工程' }));
    const state = store.getState();
    expect(state.doc.name).toBe('新工程');
    expect(state.history.undo).toHaveLength(0);
    expect(state.selection).toEqual({ trackId: null, clipId: null });
    expect(state.playheadUs).toBe(0);
    expect(state.isPlaying).toBe(false);
  });

  it('播放状态独立于文档，切换不产生历史记录', () => {
    const store = createEditorStore(createProject());
    const undoBefore = store.getState().history.undo.length;
    store.getState().setPlaying(true);
    expect(store.getState().isPlaying).toBe(true);
    expect(store.getState().history.undo).toHaveLength(undoBefore);
    store.getState().setPlaying(false);
    expect(store.getState().isPlaying).toBe(false);
  });
});
