// @vitest-environment jsdom
import {
  activeSequence,
  addAssetCommand,
  createClip,
  createMediaAsset,
  createProject,
  parseProject,
  setTrackStateCommand,
  type ProjectDoc,
} from '@videostudio/core';
import { addClipCommand } from '@videostudio/timeline';
import { createWebLocalStore, type RenderPlan, type RuntimeAdapter } from '@videostudio/runtime';
import { createEditorStore } from '@videostudio/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorSession, type EditorSession } from './session.js';

const SEC = 1_000_000;

function createRuntime(overrides: Partial<RuntimeAdapter> = {}): RuntimeAdapter {
  return {
    kind: 'web',
    capabilities: { fileSystemAccess: false, webCodecs: false, mediaRecorder: true, ffmpeg: false },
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
    ...overrides,
  };
}

const sessions: EditorSession[] = [];

function createSession(runtime: RuntimeAdapter = createRuntime()): EditorSession {
  const store = createEditorStore(createProject({ name: '会话测试' }));
  const session = createEditorSession({ store, runtime });
  sessions.push(session);
  return session;
}

function addVideoAsset(session: EditorSession): string {
  const asset = createMediaAsset({
    kind: 'video',
    name: 'a.mp4',
    path: 'a.mp4',
    durationUs: 5 * SEC,
    probe: null,
  });
  session.store.getState().dispatch(addAssetCommand(asset));
  return asset.id;
}

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  window.localStorage.clear();
  vi.useRealTimers();
});

describe('编辑器会话', () => {
  it('复制粘贴片段：粘贴到播放头且避开已有片段，并选中副本', () => {
    const session = createSession();
    const assetId = addVideoAsset(session);
    session.addAssetToTimeline(assetId);
    const track = activeSequence(session.store.getState().doc).tracks[0]!;
    const original = track.clips[0]!;

    session.store.getState().select({ trackId: track.id, clipId: original.id });
    session.copySelectedClip();
    session.store.getState().setPlayhead(2 * SEC);
    session.pasteClip();

    const clips = activeSequence(session.store.getState().doc).tracks[0]!.clips;
    expect(clips).toHaveLength(2);
    const pasted = clips.find((clip) => clip.id !== original.id)!;
    expect(pasted.timelineStartUs).toBe(5 * SEC);
    expect(pasted.label).toContain('副本');
    expect(session.store.getState().selection.clipId).toBe(pasted.id);
  });

  it('锁定轨道拒绝粘贴并提示', () => {
    const session = createSession();
    const assetId = addVideoAsset(session);
    session.addAssetToTimeline(assetId);
    const doc = session.store.getState().doc;
    const track = activeSequence(doc).tracks[0]!;
    session.store.getState().select({ trackId: track.id, clipId: track.clips[0]!.id });
    session.copySelectedClip();
    session.store.getState().dispatch(setTrackStateCommand(doc, track.id, { locked: true }));

    session.pasteClip();

    expect(activeSequence(session.store.getState().doc).tracks[0]!.clips).toHaveLength(1);
    expect(session.state.getState().message).toContain('已锁定');
  });

  it('把图片作为贴纸：放到上层轨道并套用小窗变换', () => {
    const session = createSession();
    const asset = createMediaAsset({
      kind: 'image',
      name: 'sticker.png',
      path: 'sticker.png',
      durationUs: 5 * SEC,
      probe: null,
    });
    session.store.getState().dispatch(addAssetCommand(asset));

    session.addSticker(asset.id);

    const doc = session.store.getState().doc;
    const sequence = activeSequence(doc);
    const track = sequence.tracks.find((item) => item.clips.some((clip) => clip.assetId === asset.id))!;
    expect(track.index).toBeGreaterThan(0);
    const clip = track.clips.find((item) => item.assetId === asset.id)!;
    expect(clip.label).toContain('贴纸');
    expect(clip.transform.scale).toBeCloseTo(0.3);
    expect(clip.transform.x).toBeCloseTo(0.5);
    expect(session.store.getState().selection.clipId).toBe(clip.id);
  });

  it('非图片素材不能作为贴纸', () => {
    const session = createSession();
    const assetId = addVideoAsset(session);

    session.addSticker(assetId);

    expect(session.state.getState().message).toContain('图片素材');
    expect(
      activeSequence(session.store.getState().doc).tracks.every((track) => track.clips.length === 0),
    ).toBe(true);
  });

  it('把素材加到时间轴：落在对应轨道、创建片段并选中', () => {
    const session = createSession();
    const assetId = addVideoAsset(session);

    session.addAssetToTimeline(assetId);

    const state = session.store.getState();
    const track = activeSequence(state.doc).tracks[0]!;
    expect(track.clips).toHaveLength(1);
    expect(track.clips[0]!.assetId).toBe(assetId);
    // 空时间线播放头被钳制在 0，片段从 0 开始。
    expect(track.clips[0]!.timelineStartUs).toBe(0);
    expect(track.clips[0]!.durationUs).toBe(5 * SEC);
    expect(state.selection.clipId).toBe(track.clips[0]!.id);
  });

  it('保存工程：写出合法 JSON 并更新保存状态', async () => {
    let savedText = '';
    const session = createSession(
      createRuntime({
        saveProjectText: async (text) => {
          savedText = text;
          return { saved: true, path: 'E:\\工程\\会话测试.vsproj', name: '会话测试.vsproj' };
        },
      }),
    );
    addVideoAsset(session);
    session.addAssetToTimeline(session.store.getState().doc.assets[0]!.id);

    await session.saveProject();

    const parsed = parseProject(savedText);
    expect(parsed.ok).toBe(true);
    const state = session.state.getState();
    expect(state.saveStatus).toBe('saved');
    expect(state.projectPath).toContain('会话测试.vsproj');
    expect(state.message).toContain('已保存');
    // 工程名跟随保存文件名，且写回文件内容（避免界面显示「未命名项目」）。
    expect(session.store.getState().doc.name).toBe('会话测试');
    if (parsed.ok) expect(parsed.doc.name).toBe('会话测试');
  });

  it('重新打开工程时按绝对路径恢复素材，不再整批误报缺失', async () => {
    let savedText = '';
    const first = createSession(
      createRuntime({
        saveProjectText: async (text) => {
          savedText = text;
          return { saved: true, path: 'E:\\工程\\重开测试.vsproj', name: '重开测试.vsproj' };
        },
      }),
    );
    addVideoAsset(first);
    await first.saveProject();

    const requested: string[] = [];
    const second = createSession(
      createRuntime({
        pickProjectFile: async () => ({
          path: 'E:\\工程\\重开测试.vsproj',
          name: '重开测试.vsproj',
          text: savedText,
        }),
        resolveMediaUrl: async (path) => {
          requested.push(path);
          return 'blob:恢复的素材';
        },
      }),
    );

    await second.openProject();

    const state = second.state.getState();
    expect(requested).toEqual(['a.mp4']);
    expect(second.store.getState().doc.assets).toHaveLength(1);
    expect(state.missingAssetIds).toEqual([]);
    expect(state.importing).toBe(false);
  });

  it('素材文件读不到时仍然标记为缺失', async () => {
    let savedText = '';
    const first = createSession(
      createRuntime({
        saveProjectText: async (text) => {
          savedText = text;
          return { saved: true, path: 'E:\\工程\\缺失测试.vsproj', name: '缺失测试.vsproj' };
        },
      }),
    );
    addVideoAsset(first);
    await first.saveProject();

    const second = createSession(
      createRuntime({
        pickProjectFile: async () => ({
          path: 'E:\\工程\\缺失测试.vsproj',
          name: '缺失测试.vsproj',
          text: savedText,
        }),
        resolveMediaUrl: async () => null,
      }),
    );

    await second.openProject();

    const doc = second.store.getState().doc;
    expect(second.state.getState().missingAssetIds).toEqual([doc.assets[0]!.id]);
  });

  it('分割与删除片段通过命令栈生效且可撤销', () => {
    const session = createSession();
    const assetId = addVideoAsset(session);
    session.store.getState().setPlayhead(0);
    session.addAssetToTimeline(assetId);

    session.store.getState().setPlayhead(2 * SEC);
    session.splitSelectedClip();
    expect(activeSequence(session.store.getState().doc).tracks[0]!.clips).toHaveLength(2);

    session.deleteSelectedClip();
    expect(activeSequence(session.store.getState().doc).tracks[0]!.clips).toHaveLength(1);

    session.store.getState().undo();
    expect(activeSequence(session.store.getState().doc).tracks[0]!.clips).toHaveLength(2);
  });

  it('打开非法工程时保留当前文档并给出可读错误', async () => {
    const session = createSession(
      createRuntime({
        pickProjectFile: async () => ({ path: null, name: 'bad.vsproj', text: '{"kind":"other"}' }),
      }),
    );
    const before = session.store.getState().doc;
    await session.openProject();
    expect(session.store.getState().doc).toBe(before);
    expect(session.state.getState().message).toContain('打开失败');
  });

  it('文档变更后去抖写入恢复文件，新会话可检测到草稿摘要', async () => {
    vi.useFakeTimers();
    const session = createSession();
    addVideoAsset(session);
    await vi.advanceTimersByTimeAsync(2_500);

    const raw = window.localStorage.getItem('videostudio:recovery');
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw!) as { savedAt: string; text: string };
    const parsed = parseProject(stored.text) as { ok: true; doc: ProjectDoc };
    expect(parsed.ok).toBe(true);
    expect(parsed.doc.assets).toHaveLength(1);

    session.dispose();
    sessions.splice(sessions.indexOf(session), 1);

    const second = createSession();
    await vi.waitFor(() => expect(second.state.getState().draft).not.toBeNull());
    const draft = second.state.getState().draft;
    expect(draft!.assetCount).toBe(1);
  });

  it('导出前校验时间线为空时给出真实失败原因', async () => {
    const session = createSession();
    await session.startExport();
    const state = session.state.getState();
    expect(state.exportOpen).toBe(true);
    expect(state.exportState.status).toBe('failed');
    expect(state.exportState.error).toContain('时间线为空');
  });

  it('另存为走独立保存通道，并把真实路径写入最近项目', async () => {
    let asNewCalled = 0;
    let savedText = '';
    const session = createSession(
      createRuntime({
        saveProjectTextAs: async (text) => {
          asNewCalled += 1;
          savedText = text;
          return { saved: true, path: 'E:\\工程\\另存.vsproj', name: '另存.vsproj' };
        },
      }),
    );
    addVideoAsset(session);
    await session.saveProjectAs();

    expect(asNewCalled).toBe(1);
    expect(parseProject(savedText).ok).toBe(true);
    expect(session.state.getState().settings?.recentProjects).toEqual(['E:\\工程\\另存.vsproj']);
    const persisted = JSON.parse(window.localStorage.getItem('videostudio:settings')!) as {
      recentProjects: string[];
    };
    expect(persisted.recentProjects).toEqual(['E:\\工程\\另存.vsproj']);
  });

  it('更新本地设置会持久化并更新会话状态', async () => {
    const session = createSession();
    await session.updateSettings({ autosaveIntervalMs: 5_000, backupCount: 7 });
    const settings = session.state.getState().settings;
    expect(settings?.autosaveIntervalMs).toBe(5_000);
    expect(settings?.backupCount).toBe(7);

    const persisted = JSON.parse(window.localStorage.getItem('videostudio:settings')!) as {
      autosaveIntervalMs: number;
      backupCount: number;
    };
    expect(persisted.autosaveIntervalMs).toBe(5_000);
    expect(persisted.backupCount).toBe(7);
  });

  it('Web 端打开最近项目时明确提示不支持按路径读取', async () => {
    const session = createSession();
    await session.openRecentProject('E:\\工程\\a.vsproj');
    expect(session.state.getState().message).toContain('不支持按路径打开');
    expect(session.store.getState().doc.name).toBe('会话测试');
  });

  it('设置目录选择在 Web 端给出能力边界提示', async () => {
    const session = createSession();
    await session.pickSettingsDirectory('cacheDir');
    expect(session.state.getState().message).toContain('不支持选择本地目录');
  });

  it('桌面端导出：生成真实渲染计划并回报编码器与输出', async () => {
    let received: RenderPlan | null = null;
    const session = createSession(
      createRuntime({
        capabilities: { fileSystemAccess: true, webCodecs: false, mediaRecorder: true, ffmpeg: true },
        pickExportPath: async () => 'E:\\out\\桌面测试.mp4',
        exportMp4: async (plan, onProgress) => {
          received = plan;
          onProgress({ stage: 'encoding', progress: 0.5, outTimeUs: 500_000, fps: null, message: null });
          onProgress({
            stage: 'finalizing',
            progress: 1,
            outTimeUs: 1_000_000,
            fps: null,
            message: null,
          });
          return {
            outputPath: 'E:\\out\\桌面测试.mp4',
            encoder: 'h264_mf',
            sizeBytes: 4096,
            elapsedMs: 88,
            verified: null,
            warning: null,
          };
        },
      }),
    );
    const asset = createMediaAsset({
      kind: 'video',
      name: '桌面.mp4',
      path: 'E:\\media\\桌面.mp4',
      durationUs: 1_000_000,
      probe: {
        container: 'mov,mp4',
        video: {
          codec: 'h264',
          width: 1920,
          height: 1080,
          frameRate: { num: 25, den: 1 },
          rotation: 0,
          pixelFormat: 'yuv420p',
        },
        audio: { codec: 'aac', sampleRate: 48_000, channels: 2, bitRate: 128_000 },
      },
    });
    session.store.getState().dispatch(addAssetCommand(asset));
    session.addAssetToTimeline(asset.id);

    await session.startExport();

    expect(received).not.toBeNull();
    expect(received!.layers).toHaveLength(1);
    expect(received!.layers[0]!.path).toBe('E:\\media\\桌面.mp4');
    expect(received!.audio).toHaveLength(1);
    const state = session.state.getState().exportState;
    expect(state.status).toBe('completed');
    expect(state.encoder).toBe('h264_mf');
    expect(state.outputBytes).toBe(4096);
    expect(state.outputPath).toBe('E:\\out\\桌面测试.mp4');
    expect(state.progress).toBe(1);
  });

  it('添加文字与字幕片段并选中', () => {
    const session = createSession();
    session.addTextClip();

    let state = session.store.getState();
    const textTrack = activeSequence(state.doc).tracks.find((track) => track.kind === 'text');
    expect(textTrack?.clips).toHaveLength(1);
    expect(state.selection.clipId).toBe(textTrack?.clips[0]?.id);
    expect(textTrack?.clips[0]?.text?.content).toBe('输入文字');

    session.addSubtitleClip();
    state = session.store.getState();
    const subtitleTrack = activeSequence(state.doc).tracks.find((track) => track.kind === 'subtitle');
    expect(subtitleTrack?.clips).toHaveLength(1);
    expect(subtitleTrack?.clips[0]?.subtitle?.text).toBe('输入字幕');
  });

  it('导入 SRT 生成字幕片段，导出时写入 .srt 文件', async () => {
    let savedName = '';
    let savedBlob: Blob | null = null;
    const session = createSession(
      createRuntime({
        saveExportFile: async (blob, suggestedName) => {
          savedBlob = blob;
          savedName = suggestedName;
          return { saved: true, path: null, name: suggestedName };
        },
      }),
    );
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:03,000',
      '第一条',
      '',
      '2',
      '00:00:03,500 --> 00:00:05,000',
      '第二条',
    ].join('\n');
    const file = { text: async () => srt } as unknown as File;

    await session.importSrtFile(file);

    const sequence = activeSequence(session.store.getState().doc);
    const subtitleTrack = sequence.tracks.find((track) => track.kind === 'subtitle');
    expect(subtitleTrack?.clips).toHaveLength(2);
    expect(subtitleTrack?.clips[0]).toMatchObject({
      timelineStartUs: SEC,
      durationUs: 2 * SEC,
    });

    await session.exportSubtitles();
    expect(savedName.endsWith('.srt')).toBe(true);
    expect(savedBlob).not.toBeNull();
    expect(savedBlob!.size).toBeGreaterThan(0);
  });

  it('转场仅添加到相邻片段，并可删除', () => {
    const session = createSession();
    const state = session.store.getState();
    const track = activeSequence(state.doc).tracks[0]!;
    const first = createClip({ timelineStartUs: 0, durationUs: SEC });
    const second = createClip({ timelineStartUs: SEC, durationUs: SEC });
    state.dispatch(addClipCommand(track.id, first));
    state.dispatch(addClipCommand(track.id, second));

    session.addFadeTransition(first.id, 200_000);
    let transitions = activeSequence(session.store.getState().doc).transitions;
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ fromClipId: first.id, toClipId: second.id });

    session.addFadeTransition(first.id, 200_000);
    expect(session.state.getState().message).toContain('已有转场');

    session.removeTransition(transitions[0]!.id);
    transitions = activeSequence(session.store.getState().doc).transitions;
    expect(transitions).toHaveLength(0);

    session.addDissolveTransition(first.id, 200_000);
    transitions = activeSequence(session.store.getState().doc).transitions;
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({
      type: 'dissolve',
      fromClipId: first.id,
      toClipId: second.id,
    });
    expect(session.state.getState().message).toBe('已添加溶解转场');

    session.removeTransition(transitions[0]!.id);
    expect(activeSequence(session.store.getState().doc).transitions).toHaveLength(0);
  });
});
