// @vitest-environment jsdom
import { activeSequence, createClip, createProject } from '@videostudio/core';
import { createWebLocalStore, type RuntimeAdapter } from '@videostudio/runtime';
import { createEditorStore, type EditorStore } from '@videostudio/state';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorShell } from './EditorShell.js';

const runtime: RuntimeAdapter = {
  kind: 'web',
  capabilities: { fileSystemAccess: true, webCodecs: false, mediaRecorder: true, ffmpeg: false },
  local: createWebLocalStore(window.localStorage),
  pickProjectFile: async () => null,
  openProjectAt: async () => null,
  saveProjectText: async () => ({ saved: true, path: null, name: 'demo.vsproj' }),
  saveProjectTextAs: async () => ({ saved: true, path: null, name: 'demo.vsproj' }),
  pickMediaFiles: async () => [],
  adoptMediaFiles: () => [],
  resolveMediaUrl: async () => null,
  pickDirectory: async () => null,
  pickExportPath: async () => null,
  probeMedia: async () => null,
  mediaThumbnail: async () => null,
  mediaWaveform: async () => null,
  mediaEncoders: async () => null,
  exportMp4: async () => {
    throw new Error('测试运行时不支持 MP4 导出');
  },
  cancelMp4Export: async () => undefined,
  saveExportFile: async () => ({ saved: true, path: null, name: 'demo.webm' }),
  releaseMediaUrl: () => undefined,
  log: () => undefined,
};

function createFixtureStore(): EditorStore {
  const doc = createProject({ name: '测试工程' });
  activeSequence(doc).tracks[0]?.clips.push(
    createClip({ timelineStartUs: 0, durationUs: 1_000_000, kind: 'solid', color: '#333333' }),
  );
  return createEditorStore(doc, { zoom: 90 });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('编辑器外壳与双模式', () => {
  it('默认渲染基础模式，可切换到专业模式且工程与 UI 状态不丢失', () => {
    const store = createFixtureStore();
    store.getState().setPlayhead(500_000);
    store.getState().select({ trackId: 'trk_a', clipId: 'clp_a' });

    const { container } = render(<EditorShell store={store} runtime={runtime} />);
    expect(container.querySelector('[data-shell="basic"]')).not.toBeNull();

    const before = store.getState();
    const docRef = before.doc;
    const undoLength = before.history.undo.length;

    fireEvent.click(screen.getByRole('button', { name: '专业模式' }));

    const after = store.getState();
    expect(container.querySelector('[data-shell="pro"]')).not.toBeNull();
    expect(after.mode).toBe('pro');
    expect(after.doc).toBe(docRef);
    expect(after.playheadUs).toBe(before.playheadUs);
    expect(after.zoom).toBe(before.zoom);
    expect(after.selection).toEqual(before.selection);
    expect(after.history.undo).toHaveLength(undoLength);
  });

  it('时间轴工具栏添加轨道后可通过按钮与 Ctrl+Z 撤销', () => {
    const store = createFixtureStore();
    const initialTracks = activeSequence(store.getState().doc).tracks.length;

    render(<EditorShell store={store} runtime={runtime} />);
    fireEvent.click(screen.getByRole('button', { name: '添加视频轨' }));
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(initialTracks + 1);

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(initialTracks);

    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(activeSequence(store.getState().doc).tracks).toHaveLength(initialTracks + 1);
  });

  it('方向键按一帧步进移动播放头', () => {
    const store = createFixtureStore();
    render(<EditorShell store={store} runtime={runtime} />);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const oneFrameUs = store.getState().playheadUs;
    expect(oneFrameUs).toBeGreaterThan(30_000);

    fireEvent.keyDown(window, { key: 'End' });
    expect(store.getState().playheadUs).toBe(1_000_000);

    fireEvent.keyDown(window, { key: 'Home' });
    expect(store.getState().playheadUs).toBe(0);
  });

  it('Space 切换播放状态，选中片段后 Delete 可删除且可撤销', () => {
    const store = createFixtureStore();
    const clipId = activeSequence(store.getState().doc).tracks[0]!.clips[0]!.id;
    render(<EditorShell store={store} runtime={runtime} />);

    fireEvent.keyDown(window, { code: 'Space' });
    expect(store.getState().isPlaying).toBe(true);
    fireEvent.keyDown(window, { code: 'Space' });
    expect(store.getState().isPlaying).toBe(false);

    store.getState().select({ trackId: activeSequence(store.getState().doc).tracks[0]!.id, clipId });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(activeSequence(store.getState().doc).tracks[0]!.clips).toHaveLength(0);

    store.getState().undo();
    expect(activeSequence(store.getState().doc).tracks[0]!.clips).toHaveLength(1);
  });

  it('导出按钮打开真实导出面板并显示能力边界', () => {
    const store = createFixtureStore();
    render(<EditorShell store={store} runtime={runtime} />);

    fireEvent.click(screen.getByRole('button', { name: '导出' }));
    const dialog = screen.getByRole('dialog', { name: '导出视频' });
    expect(dialog.textContent).toContain('浏览器环境');
    expect(dialog.textContent).toContain('MP4 需要桌面端 FFmpeg');
  });
});
