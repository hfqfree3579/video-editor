/**
 * 编辑器会话：把 store、runtime、媒体引擎与工程 IO 组合成最小闭环。
 * 约束：所有文档修改都经命令系统；UI 组件只调用会话/命令，不直接改 doc。
 */

import {
  activeSequence,
  addAssetCommand,
  addTrackCommand,
  createClip,
  createMediaAsset,
  createProject,
  findAsset,
  findClip,
  fpsAsNumber,
  newId,
  parseProject,
  parseSrt,
  projectDurationUs,
  relocateAssetCommand,
  renameProjectCommand,
  removeAssetCommand,
  serializeProject,
  serializeSrt,
  type Clip,
  type MediaProbe,
  type ProjectDoc,
  type TextStyle,
  type Track,
  type TrackKind,
  type Us,
} from '@videostudio/core';
import {
  addClipCommand,
  addClipsCommand,
  addTransitionCommand,
  canPlaceClip,
  defaultTrack,
  findOverlap,
  nextFreeStart,
  removeClipCommand,
  removeTransitionCommand,
  splitClipCommand,
} from '@videostudio/timeline';
import {
  buildRenderPlan,
  createExportState,
  isExportActive,
  reduceExport,
  WebmRecorder,
  type ExportState,
} from '@videostudio/export';
import {
  inferAssetKind,
  normalizeSettings,
  probeMediaUrl,
  withRecentProject,
  type AppSettings,
  type DefaultDirectories,
  type MediaProbeResult,
  type ModelEntry,
  type PickedMediaFile,
  type PickedProjectFile,
  type RuntimeAdapter,
} from '@videostudio/runtime';
import type { EditorStore } from '@videostudio/state';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { MediaEngine } from './engine.js';

export type SaveStatus = 'clean' | 'dirty' | 'saving' | 'saved' | 'error';

export interface DraftSummary {
  savedAt: string;
  name: string;
  durationUs: Us;
  clipCount: number;
  assetCount: number;
}

export interface SessionState {
  saveStatus: SaveStatus;
  /** 面向用户的即时提示（成功/失败/能力边界）。 */
  message: string | null;
  importing: boolean;
  importError: string | null;
  projectPath: string | null;
  /** 重新打开工程后无法解析出本地文件的素材（Web 端无真实路径）。 */
  missingAssetIds: string[];
  draft: DraftSummary | null;
  exportOpen: boolean;
  exportState: ExportState;
  exportCapabilityNote: string;
  /** 本地设置（目录、自动保存间隔、备份份数、日志级别、最近项目）。 */
  settings: AppSettings | null;
  defaultDirs: DefaultDirectories | null;
  settingsOpen: boolean;
  recentOpen: boolean;
  modelEntries: ModelEntry[];
  /** 缓存清理结果（真实文件数量）。 */
  cacheMessage: string | null;
  /** 素材真实缩略图（data URL，按 assetId 索引）。 */
  thumbnails: Record<string, string>;
  /** 真实音频峰值（0~1，按 assetId 索引）。 */
  waveforms: Record<string, number[]>;
  /** 预览主音量（0~1），不影响导出。 */
  previewVolume: number;
}

export interface EditorSession {
  readonly store: EditorStore;
  readonly runtime: RuntimeAdapter;
  readonly state: StoreApi<SessionState>;
  readonly engine: MediaEngine;
  readonly urls: ReadonlyMap<string, string>;
  attachPreviewCanvas(canvas: HTMLCanvasElement | null): void;
  seekTo(timeUs: Us): void;
  stopPlayback(): void;
  stepFrame(delta: number): void;
  setPreviewVolume(volume: number): void;
  startPlayback(): void;
  pausePlayback(): void;
  togglePlayback(): void;
  importMediaFromPicker(): Promise<void>;
  importDroppedFiles(files: File[]): Promise<void>;
  addAssetToTimeline(assetId: string): void;
  addAssetAt(assetId: string, trackId: string, startUs: Us): void;
  /** 把图片素材作为贴纸叠加：自动放到上层视频轨并套用小窗默认缩放。 */
  addSticker(assetId: string): void;
  addTextClip(): void;
  addSubtitleClip(): void;
  importSrtFile(file: File): Promise<void>;
  exportSubtitles(): Promise<void>;
  addFadeTransition(clipId: string, durationUs: Us): void;
  addWipeTransition(clipId: string, durationUs: Us): void;
  addDissolveTransition(clipId: string, durationUs: Us): void;
  removeTransition(transitionId: string): void;
  removeAsset(assetId: string): void;
  relocateAsset(assetId: string): Promise<void>;
  copySelectedClip(): void;
  pasteClip(): void;
  splitSelectedClip(): void;
  deleteSelectedClip(): void;
  saveProject(): Promise<void>;
  saveProjectAs(): Promise<void>;
  openProject(): Promise<void>;
  openRecentProject(path: string): Promise<void>;
  newProject(): void;
  restoreDraft(): void;
  discardDraft(): void;
  openSettings(): void;
  closeSettings(): void;
  updateSettings(patch: Partial<AppSettings>): Promise<void>;
  pickSettingsDirectory(field: SettingsDirectoryField): Promise<void>;
  clearCache(): Promise<void>;
  refreshModels(): Promise<void>;
  setRecentOpen(open: boolean): void;
  setExportOpen(open: boolean): void;
  startExport(): Promise<void>;
  cancelExport(): void;
  dismissMessage(): void;
  dispose(): void;
}

export type SettingsDirectoryField = 'cacheDir' | 'modelDir' | 'recoveryDir' | 'backupDir';

const AUTOSAVE_DELAY_MS = 2_000;
const IMAGE_DEFAULT_DURATION_US = 5_000_000;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toCoreProbe(result: MediaProbeResult): MediaProbe {
  return {
    container: result.container,
    video: result.video
      ? {
          codec: result.video.codec,
          width: result.video.width,
          height: result.video.height,
          frameRate: result.video.frameRate,
          rotation: result.video.rotation as 0 | 90 | 180 | 270,
          pixelFormat: result.video.pixelFormat,
        }
      : null,
    audio: result.audio
      ? {
          codec: result.audio.codec,
          sampleRate: result.audio.sampleRate,
          channels: result.audio.channels,
          bitRate: result.audio.bitRate,
        }
      : null,
  };
}

function summarizeDraft(doc: ProjectDoc, savedAt: string): DraftSummary {
  let clipCount = 0;
  for (const track of activeSequence(doc).tracks) clipCount += track.clips.length;
  return {
    savedAt,
    name: doc.name,
    durationUs: projectDurationUs(doc),
    clipCount,
    assetCount: doc.assets.length,
  };
}

export interface CreateSessionOptions {
  store: EditorStore;
  runtime: RuntimeAdapter;
}

export function createEditorSession({ store, runtime }: CreateSessionOptions): EditorSession {
  const urls = new Map<string, string>();
  let previewCanvas: HTMLCanvasElement | null = null;
  let exportRecorder: WebmRecorder | null = null;
  let pendingDraftText: string | null = null;
  let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  let autosaveDelayMs = AUTOSAVE_DELAY_MS;
  let suppressDirty = false;
  let lastProgressAt = 0;
  let mp4Exporting = false;
  let clipboard: { trackId: string; trackKind: TrackKind; clip: Clip } | null = null;

  const engine = new MediaEngine({
    getDoc: () => store.getState().doc,
    getUrl: (assetId) => urls.get(assetId) ?? null,
  });

  const capabilitiesNote = runtime.capabilities.ffmpeg
    ? '桌面端：FFmpeg 真实 MP4（H.264 + AAC）；优先 h264_mf 硬件编码，失败自动回退 libopenh264。'
    : runtime.capabilities.mediaRecorder
      ? '当前为浏览器环境：导出 WebM（MediaRecorder 实时录制）。MP4 需要桌面端 FFmpeg。'
      : '当前运行时不支持 MediaRecorder，无法导出。MP4 需要桌面端 FFmpeg。';

  const sessionStore = createStore<SessionState>()(() => ({
    saveStatus: 'dirty',
    message: null,
    importing: false,
    importError: null,
    projectPath: null,
    missingAssetIds: [],
    draft: null,
    exportOpen: false,
    exportState: createExportState(),
    exportCapabilityNote: capabilitiesNote,
    settings: null,
    defaultDirs: null,
    settingsOpen: false,
    recentOpen: false,
    modelEntries: [],
    cacheMessage: null,
    thumbnails: {},
    waveforms: {},
    previewVolume: 1,
  }));

  const setState = (patch: Partial<SessionState>): void => {
    sessionStore.setState(patch);
  };

  const computeMissing = (): string[] =>
    store
      .getState()
      .doc.assets.filter((asset) => !urls.has(asset.id))
      .map((asset) => asset.id);

  /**
   * 打开工程后按素材路径重新建立可播放 URL。
   * 只有真正读不到文件的素材才会进入 missingAssetIds，避免“重开工程全部显示缺失”。
   */
  const adoptProjectAssets = async (): Promise<void> => {
    const assets = store.getState().doc.assets;
    const candidates = assets.filter(
      (asset) =>
        asset.source.type === 'file' &&
        asset.source.pathKind === 'absolute' &&
        asset.source.path.trim() !== '' &&
        !urls.has(asset.id),
    );
    if (candidates.length === 0) {
      setState({ missingAssetIds: computeMissing() });
      return;
    }
    setState({ importing: true });
    try {
      await Promise.all(
        candidates.map(async (asset) => {
          const url = await runtime.resolveMediaUrl(asset.source.path).catch(() => null);
          if (url) urls.set(asset.id, url);
        }),
      );
    } finally {
      setState({ importing: false, missingAssetIds: computeMissing() });
    }
  };

  const clearDraft = (): void => {
    setState({ draft: null });
    void runtime.local.clearRecovery().catch((error: unknown) =>
      runtime.log({
        level: 'warn',
        scope: 'autosave',
        message: '清理恢复文件失败',
        detail: { error: describeError(error) },
      }),
    );
  };

  const writeDraft = (): void => {
    const doc = store.getState().doc;
    const savedAt = new Date().toISOString();
    void runtime.local.writeRecovery(serializeProject(doc), savedAt).catch((error: unknown) =>
      runtime.log({
        level: 'warn',
        scope: 'autosave',
        message: '自动保存失败（恢复目录不可写或空间不足）',
        detail: { error: describeError(error) },
      }),
    );
  };

  const scheduleAutosave = (): void => {
    if (autosaveTimer !== null) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      writeDraft();
    }, autosaveDelayMs);
  };

  const markDirty = (): void => {
    if (suppressDirty) return;
    setState({ saveStatus: 'dirty' });
    scheduleAutosave();
  };

  /** 从保存文件名推导工程名（去掉扩展名）。 */
  const savedProjectName = (fileName: string): string =>
    fileName.replace(/\.(vsproj|json)$/i, '').trim();

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.doc !== previous.doc) markDirty();
  });

  // 启动时加载本地设置与恢复文件（仅提示，不自动覆盖当前工程）。
  const initialize = async (): Promise<void> => {
    try {
      const settings = await runtime.local.loadSettings();
      autosaveDelayMs = settings.autosaveIntervalMs;
      setState({ settings });
      const dirs = await runtime.local.defaultDirectories().catch(() => null);
      if (dirs) setState({ defaultDirs: dirs });
      const recovery = await runtime.local.readRecovery();
      if (recovery) {
        const parsed = parseProject(recovery.text);
        if (parsed.ok) {
          pendingDraftText = recovery.text;
          setState({ draft: summarizeDraft(parsed.doc, recovery.savedAt) });
        } else {
          setState({ message: '上次的恢复文件已损坏，已忽略' });
          await runtime.local.clearRecovery().catch(() => undefined);
        }
      }
    } catch (error) {
      runtime.log({
        level: 'warn',
        scope: 'settings',
        message: '读取本地设置失败，已使用默认值',
        detail: { error: describeError(error) },
      });
    }
  };
  void initialize();

  engine.setFrameListener((timeUs) => {
    store.getState().setPlayhead(timeUs);
    if (!exportRecorder) return;
    const now = performance.now();
    if (now - lastProgressAt < 120) return;
    lastProgressAt = now;
    const current = sessionStore.getState().exportState;
    setState({ exportState: reduceExport(current, { type: 'progress', renderedUs: timeUs }) });
  });

  engine.setEndedListener(() => {
    store.getState().setPlaying(false);
    if (exportRecorder) void finishExport();
  });

  function startPlayback(): void {
    const state = store.getState();
    const duration = projectDurationUs(state.doc);
    if (duration <= 0) {
      setState({ message: '时间线为空：请先导入素材并添加到时间轴' });
      return;
    }
    if (state.playheadUs >= duration) state.setPlayhead(0);
    const from = store.getState().playheadUs;
    engine.seek(from);
    engine.start(from);
    store.getState().setPlaying(true);
  }

  function pausePlayback(): void {
    engine.pause();
    store.getState().setPlaying(false);
    store.getState().setPlayhead(engine.currentTimeUs);
  }

  function seekTo(timeUs: Us): void {
    engine.seek(timeUs);
    store.getState().setPlayhead(engine.currentTimeUs);
  }

  function stopPlayback(): void {
    engine.pause();
    engine.seek(0);
    store.getState().setPlaying(false);
    store.getState().setPlayhead(0);
  }

  function stepFrame(delta: number): void {
    pausePlayback();
    const sequence = activeSequence(store.getState().doc);
    const frameUs = (1_000_000 * sequence.frameRate.den) / sequence.frameRate.num;
    const current = store.getState().playheadUs;
    const next = Math.round(current / frameUs + delta) * frameUs;
    seekTo(Math.max(0, Math.min(projectDurationUs(store.getState().doc), next)));
  }

  function setPreviewVolume(volume: number): void {
    const value = Math.min(1, Math.max(0, volume));
    setState({ previewVolume: value });
    engine.setMasterVolume(value);
  }

  async function importPickedFiles(
    picked: { name: string; path: string | null; url: string; probe?: MediaProbeResult | null }[],
  ): Promise<void> {
    if (picked.length === 0) return;
    setState({ importing: true, importError: null });
    const errors: string[] = [];
    let imported = 0;

    for (const file of picked) {
      const kind = inferAssetKind(file.name);
      if (!kind) {
        errors.push(`${file.name}：不支持的文件类型`);
        runtime.releaseMediaUrl(file.url);
        continue;
      }
      try {
        // 桌面端优先使用 ffprobe 的真实结果；缺失时回退到 HTMLMediaElement 探测。
        let probe: MediaProbe | null = file.probe ? toCoreProbe(file.probe) : null;
        let durationUs = kind === 'image' ? null : (file.probe?.durationUs ?? null);
        if (kind !== 'image' && (probe === null || durationUs === null || durationUs <= 0)) {
          const fallback = await probeMediaUrl(file.url, kind, file.name);
          probe = probe ?? fallback.probe;
          if (durationUs === null || durationUs <= 0) durationUs = fallback.durationUs;
        }
        if (kind === 'image') durationUs = null;

        const mediaAsset = createMediaAsset({
          kind,
          name: file.name,
          path: file.path ?? file.name,
          pathKind: file.path ? 'absolute' : 'relative',
          durationUs,
          probe,
        });
        store.getState().dispatch(addAssetCommand(mediaAsset));
        urls.set(mediaAsset.id, file.url);
        imported += 1;

        if (kind !== 'audio' && file.path && runtime.capabilities.ffmpeg) {
          const atUs = kind === 'image' ? 0 : Math.min(1_000_000, Math.floor((durationUs ?? 0) / 10));
          void runtime
            .mediaThumbnail(file.path, atUs, 160)
            .then((dataUrl) => {
              if (!dataUrl) return;
              setState({
                thumbnails: { ...sessionStore.getState().thumbnails, [mediaAsset.id]: dataUrl },
              });
            })
            .catch((error: unknown) =>
              runtime.log({
                level: 'warn',
                scope: 'media',
                message: '缩略图生成失败',
                detail: { name: file.name, error: describeError(error) },
              }),
            );
        }
        if (file.path && runtime.capabilities.ffmpeg && probe?.audio) {
          void runtime
            .mediaWaveform(file.path, 800)
            .then((peaks) => {
              if (!peaks || peaks.length === 0) return;
              setState({
                waveforms: { ...sessionStore.getState().waveforms, [mediaAsset.id]: peaks },
              });
            })
            .catch((error: unknown) =>
              runtime.log({
                level: 'warn',
                scope: 'media',
                message: '波形生成失败',
                detail: { name: file.name, error: describeError(error) },
              }),
            );
        }
      } catch (error) {
        errors.push(`${file.name}：${describeError(error)}`);
        runtime.releaseMediaUrl(file.url);
      }
    }

    setState({
      importing: false,
      importError: errors.length > 0 ? errors.join('\n') : null,
      missingAssetIds: computeMissing(),
      message: imported > 0 ? `已导入 ${imported} 个素材` : null,
    });
    runtime.log({
      level: errors.length > 0 ? 'warn' : 'info',
      scope: 'media',
      message: `素材导入完成：成功 ${imported}，失败 ${errors.length}`,
    });
  }

  function addAssetAt(assetId: string, trackId: string, startUs: Us): void {
    const doc = store.getState().doc;
    const asset = findAsset(doc, assetId);
    if (!asset) return;
    const track = activeSequence(doc).tracks.find((item) => item.id === trackId) ?? null;
    if (!track) return;

    const durationUs = asset.durationUs ?? IMAGE_DEFAULT_DURATION_US;
    const range = {
      startUs: Math.max(0, Math.round(startUs)),
      endUs: Math.max(0, Math.round(startUs)) + durationUs,
    };
    const start = findOverlap(track, range)
      ? nextFreeStart(track, range.startUs, durationUs)
      : range.startUs;

    const clip = createClip({
      assetId,
      timelineStartUs: start,
      durationUs,
      label: asset.name,
    });
    store.getState().dispatch(addClipCommand(track.id, clip));
    store.getState().select({ trackId: track.id, clipId: clip.id });
    runtime.log({
      level: 'info',
      scope: 'timeline',
      message: '片段已添加',
      detail: { assetId, trackId: track.id, startUs: start, durationUs },
    });
  }

  /** 贴纸 = 透明图片叠加：优先复用空白上层视频轨，否则新建一条。 */
  function addSticker(assetId: string): void {
    const doc = store.getState().doc;
    const asset = findAsset(doc, assetId);
    if (!asset) return;
    if (asset.kind !== 'image') {
      setState({ message: '贴纸需要图片素材（PNG/WebP 透明背景效果最好）' });
      return;
    }
    const sequence = activeSequence(doc);
    const videoTracks = sequence.tracks
      .filter((track) => track.kind === 'video')
      .sort((a, b) => a.index - b.index);
    let track = videoTracks.find((item) => item.index > 0 && item.clips.length === 0) ?? null;
    if (!track) {
      store.getState().dispatch(addTrackCommand('video'));
      const next = activeSequence(store.getState().doc);
      track =
        [...next.tracks].filter((item) => item.kind === 'video').sort((a, b) => b.index - a.index)[0] ??
        null;
    }
    if (!track) {
      setState({ message: '无法创建贴纸轨道' });
      return;
    }

    const durationUs = IMAGE_DEFAULT_DURATION_US;
    const start = nextFreeStart(track, store.getState().playheadUs, durationUs);
    const clip = createClip({
      assetId,
      timelineStartUs: start,
      durationUs,
      label: `贴纸：${asset.name}`,
      transform: { x: 0.5, y: 0.5, scale: 0.3, rotationDeg: 0, opacity: 1 },
    });
    store.getState().dispatch(addClipCommand(track.id, clip));
    store.getState().select({ trackId: track.id, clipId: clip.id });
    setState({ message: `已添加贴纸：${asset.name}` });
  }

  function addAssetToTimeline(assetId: string): void {
    const doc = store.getState().doc;
    const asset = findAsset(doc, assetId);
    if (!asset) return;
    const trackKind = asset.kind === 'audio' ? 'audio' : 'video';
    let track = defaultTrack(doc, trackKind);

    if (!track) {
      store.getState().dispatch(addTrackCommand(trackKind));
      track = defaultTrack(store.getState().doc, trackKind);
      if (!track) return;
    }

    const durationUs = asset.durationUs ?? IMAGE_DEFAULT_DURATION_US;
    const start = nextFreeStart(track, store.getState().playheadUs, durationUs);
    const clip = createClip({
      assetId,
      timelineStartUs: start,
      durationUs,
      label: asset.name,
    });
    store.getState().dispatch(addClipCommand(track.id, clip));
    store.getState().select({ trackId: track.id, clipId: clip.id });
  }

  function ensureTrack(kind: TrackKind, name: string): Track | null {
    const existing = defaultTrack(store.getState().doc, kind);
    if (existing) return existing;
    store.getState().dispatch(addTrackCommand(kind, name));
    return defaultTrack(store.getState().doc, kind);
  }

  function baseTextStyle(content: string, fontSizePx: number): TextStyle {
    return {
      content,
      fontFamily: 'Microsoft YaHei',
      fontSizePx,
      fontWeight: 600,
      color: '#ffffff',
      backgroundColor: null,
      align: 'center',
      lineHeight: 1.3,
      strokeColor: '#000000',
      strokeWidthPx: 3,
      shadowColor: '#000000',
      shadowOffsetPx: 2,
    };
  }

  function addTextClip(): void {
    const track = ensureTrack('text', '文字');
    if (!track) {
      setState({ message: '无法创建文字轨道' });
      return;
    }
    const durationUs = 3_000_000;
    const start = nextFreeStart(track, store.getState().playheadUs, durationUs);
    const clip = createClip({
      kind: 'text',
      timelineStartUs: start,
      durationUs,
      label: '文字',
      text: baseTextStyle('输入文字', 64),
    });
    store.getState().dispatch(addClipCommand(track.id, clip));
    store.getState().select({ trackId: track.id, clipId: clip.id });
    setState({ message: '已添加文字片段，可在右侧编辑内容与样式' });
  }

  function addSubtitleClip(): void {
    const track = ensureTrack('subtitle', '字幕');
    if (!track) {
      setState({ message: '无法创建字幕轨道' });
      return;
    }
    const durationUs = 2_000_000;
    const start = nextFreeStart(track, store.getState().playheadUs, durationUs);
    const clip = createClip({
      kind: 'subtitle',
      timelineStartUs: start,
      durationUs,
      label: '字幕',
      subtitle: { text: '输入字幕', language: 'zh-CN', source: 'manual', confidence: null },
      text: baseTextStyle('输入字幕', 44),
    });
    store.getState().dispatch(addClipCommand(track.id, clip));
    store.getState().select({ trackId: track.id, clipId: clip.id });
    setState({ message: '已添加字幕片段，可在右侧编辑文本与时间' });
  }

  async function importSrtFile(file: File): Promise<void> {
    let content: string;
    try {
      content = await file.text();
    } catch (error) {
      setState({ message: `读取 SRT 失败：${describeError(error)}` });
      return;
    }
    const parsed = parseSrt(content);
    if (parsed.cues.length === 0) {
      setState({
        message: `SRT 中没有可用字幕${parsed.errors.length > 0 ? `：${parsed.errors[0]}` : ''}`,
      });
      return;
    }
    const track = ensureTrack('subtitle', '字幕');
    if (!track) {
      setState({ message: '无法创建字幕轨道' });
      return;
    }
    const accepted: Clip[] = [];
    let skipped = 0;
    for (const cue of parsed.cues) {
      const durationUs = cue.endUs - cue.startUs;
      const probe: Track = { ...track, clips: [...track.clips, ...accepted] };
      if (!canPlaceClip(probe, null, cue.startUs, durationUs).ok) {
        skipped += 1;
        continue;
      }
      accepted.push(
        createClip({
          kind: 'subtitle',
          timelineStartUs: cue.startUs,
          durationUs,
          label: cue.text.split('\n')[0]?.slice(0, 24) || '字幕',
          subtitle: {
            text: cue.text,
            language: 'zh-CN',
            source: 'manual',
            confidence: null,
          },
          text: baseTextStyle(cue.text, 44),
        }),
      );
    }
    if (accepted.length === 0) {
      setState({ message: '所有字幕都与现有片段重叠，未导入' });
      return;
    }
    try {
      store.getState().dispatch(addClipsCommand(track.id, accepted));
    } catch (error) {
      setState({ message: `导入 SRT 失败：${describeError(error)}` });
      return;
    }
    const notes = [`已导入 ${accepted.length} 条字幕`];
    if (skipped > 0) notes.push(`${skipped} 条与现有片段重叠已跳过`);
    if (parsed.errors.length > 0) notes.push(`${parsed.errors.length} 条格式错误已忽略`);
    setState({ message: notes.join('；') });
  }

  async function exportSubtitles(): Promise<void> {
    const doc = store.getState().doc;
    const cues: { startUs: Us; endUs: Us; text: string }[] = [];
    for (const track of activeSequence(doc).tracks) {
      if (track.kind !== 'subtitle') continue;
      for (const clip of track.clips) {
        const text = clip.subtitle?.text ?? clip.text?.content ?? '';
        if (text.trim() === '') continue;
        cues.push({
          startUs: clip.timelineStartUs,
          endUs: clip.timelineStartUs + clip.durationUs,
          text,
        });
      }
    }
    if (cues.length === 0) {
      setState({ message: '当前工程没有字幕可导出' });
      return;
    }
    cues.sort((a, b) => a.startUs - b.startUs);
    try {
      const blob = new Blob([serializeSrt(cues)], { type: 'application/x-subrip;charset=utf-8' });
      const result = await runtime.saveExportFile(blob, `${doc.name}.srt`);
      setState({ message: `已导出 ${cues.length} 条字幕：${result.name}` });
    } catch (error) {
      setState({ message: `导出 SRT 失败：${describeError(error)}` });
    }
  }

  function addTransition(clipId: string, durationUs: Us, type: 'fade' | 'wipe' | 'dissolve'): void {
    const state = store.getState();
    const found = findClip(state.doc, clipId);
    if (!found) return;
    const clip = found.clip;
    const track = activeSequence(state.doc).tracks.find((item) =>
      item.clips.some((entry) => entry.id === clipId),
    );
    if (!track) return;
    const endUs = clip.timelineStartUs + clip.durationUs;
    const next = track.clips
      .filter((entry) => entry.timelineStartUs >= endUs && entry.id !== clip.id)
      .sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0];
    if (!next) {
      setState({ message: '当前片段右侧没有片段，无法添加转场' });
      return;
    }
    if (next.timelineStartUs !== endUs) {
      setState({ message: '右侧片段没有紧贴当前片段，请先对齐后再添加转场' });
      return;
    }
    try {
      state.dispatch(addTransitionCommand(state.doc, clip.id, next.id, { type, durationUs }));
      const label = type === 'wipe' ? '擦除' : type === 'dissolve' ? '溶解' : '淡入淡出';
      setState({ message: `已添加${label}转场` });
    } catch (error) {
      setState({ message: `无法添加转场：${describeError(error)}` });
    }
  }

  function addFadeTransition(clipId: string, durationUs: Us): void {
    addTransition(clipId, durationUs, 'fade');
  }

  function addWipeTransition(clipId: string, durationUs: Us): void {
    addTransition(clipId, durationUs, 'wipe');
  }

  function addDissolveTransition(clipId: string, durationUs: Us): void {
    addTransition(clipId, durationUs, 'dissolve');
  }

  function removeTransition(transitionId: string): void {
    const state = store.getState();
    try {
      state.dispatch(removeTransitionCommand(state.doc, transitionId));
      setState({ message: '已删除转场' });
    } catch (error) {
      setState({ message: `无法删除转场：${describeError(error)}` });
    }
  }

  function removeAsset(assetId: string): void {
    const doc = store.getState().doc;
    if (!findAsset(doc, assetId)) return;
    store.getState().dispatch(removeAssetCommand(doc, assetId));
    const url = urls.get(assetId);
    if (url) runtime.releaseMediaUrl(url);
    urls.delete(assetId);
    setState({ missingAssetIds: computeMissing() });
  }

  async function relocateAsset(assetId: string): Promise<void> {
    const doc = store.getState().doc;
    const asset = findAsset(doc, assetId);
    if (!asset) return;
    let picked: PickedMediaFile[];
    try {
      picked = await runtime.pickMediaFiles();
    } catch (error) {
      setState({ message: `选择素材失败：${describeError(error)}` });
      return;
    }
    if (picked.length === 0) return;
    const file = picked[0]!;
    const kind = inferAssetKind(file.name);
    if (!kind || kind !== asset.kind) {
      runtime.releaseMediaUrl(file.url);
      setState({ message: `重新定位失败：文件类型与「${asset.name}」不一致` });
      return;
    }

    try {
      let probe: MediaProbe | null = file.probe ? toCoreProbe(file.probe) : null;
      let durationUs = kind === 'image' ? null : (file.probe?.durationUs ?? null);
      if (kind !== 'image' && (probe === null || durationUs === null || durationUs <= 0)) {
        const fallback = await probeMediaUrl(file.url, kind, file.name);
        probe = probe ?? fallback.probe;
        if (durationUs === null || durationUs <= 0) durationUs = fallback.durationUs;
      }
      store.getState().dispatch(
        relocateAssetCommand(store.getState().doc, assetId, {
          name: asset.name,
          source: {
            type: 'file',
            pathKind: file.path ? 'absolute' : 'relative',
            path: file.path ?? file.name,
          },
          durationUs,
          probe,
        }),
      );
      const previousUrl = urls.get(assetId);
      if (previousUrl) runtime.releaseMediaUrl(previousUrl);
      urls.set(assetId, file.url);
      setState({
        missingAssetIds: computeMissing(),
        message: `已重新定位素材「${asset.name}」：${file.name}`,
        thumbnails: Object.fromEntries(
          Object.entries(sessionStore.getState().thumbnails).filter(([id]) => id !== assetId),
        ),
      });

      if (file.path && runtime.capabilities.ffmpeg) {
        if (kind !== 'audio') {
          const atUs = kind === 'image' ? 0 : Math.min(1_000_000, Math.floor((durationUs ?? 0) / 10));
          void runtime
            .mediaThumbnail(file.path, atUs, 160)
            .then((dataUrl) => {
              if (!dataUrl) return;
              setState({
                thumbnails: { ...sessionStore.getState().thumbnails, [assetId]: dataUrl },
              });
            })
            .catch(() => undefined);
        }
        if (probe?.audio) {
          void runtime
            .mediaWaveform(file.path, 800)
            .then((peaks) => {
              if (!peaks || peaks.length === 0) return;
              setState({
                waveforms: { ...sessionStore.getState().waveforms, [assetId]: peaks },
              });
            })
            .catch(() => undefined);
        }
      }
    } catch (error) {
      runtime.releaseMediaUrl(file.url);
      setState({ message: `重新定位失败：${describeError(error)}` });
    }
  }

  function copySelectedClip(): void {
    const state = store.getState();
    const clipId = state.selection.clipId;
    if (!clipId) {
      setState({ message: '请先选中要复制的片段' });
      return;
    }
    const found = findClip(state.doc, clipId);
    if (!found) return;
    clipboard = {
      trackId: found.track.id,
      trackKind: found.track.kind,
      clip: structuredClone(found.clip),
    };
    setState({ message: `已复制片段「${found.clip.label}」` });
  }

  function pasteClip(): void {
    if (!clipboard) {
      setState({ message: '剪贴板为空，请先复制片段' });
      return;
    }
    const doc = store.getState().doc;
    const sequence = activeSequence(doc);
    let track = sequence.tracks.find((item) => item.id === clipboard!.trackId) ?? null;
    if (!track) {
      track = sequence.tracks.find((item) => item.kind === clipboard!.trackKind) ?? null;
    }
    if (!track) {
      setState({ message: '原片段所在轨道已不存在，无法粘贴' });
      return;
    }
    if (track.locked) {
      setState({ message: `轨道「${track.name}」已锁定，无法粘贴` });
      return;
    }
    const durationUs = clipboard.clip.durationUs;
    const start = nextFreeStart(track, store.getState().playheadUs, durationUs);
    const clip = createClip({
      ...structuredClone(clipboard.clip),
      id: newId('clp'),
      timelineStartUs: start,
      label: `${clipboard.clip.label} 副本`,
    });
    try {
      store.getState().dispatch(addClipCommand(track.id, clip));
    } catch (error) {
      setState({ message: `无法粘贴：${describeError(error)}` });
      return;
    }
    store.getState().select({ trackId: track.id, clipId: clip.id });
    setState({ message: `已粘贴片段「${clip.label}」` });
  }

  function splitSelectedClip(): void {
    const state = store.getState();
    const clipId = state.selection.clipId;
    if (!clipId) {
      setState({ message: '请先选中要分割的片段' });
      return;
    }
    const found = findClip(state.doc, clipId);
    if (!found) return;
    const rightClipId = newId('clp');
    try {
      state.dispatch(splitClipCommand(state.doc, clipId, state.playheadUs, { rightClipId }));
    } catch (error) {
      setState({ message: `无法分割：${describeError(error)}` });
      return;
    }
    store.getState().select({ clipId: rightClipId });
    setState({ message: '已在播放头分割片段' });
  }

  function deleteSelectedClip(): void {
    const state = store.getState();
    const clipId = state.selection.clipId;
    if (!clipId || !findClip(state.doc, clipId)) return;
    state.dispatch(removeClipCommand(state.doc, clipId));
    state.select({ clipId: null });
  }

  async function rememberProject(path: string | null): Promise<void> {
    if (!path) return;
    const current = sessionStore.getState().settings;
    if (!current) return;
    try {
      const saved = await runtime.local.saveSettings({
        ...current,
        recentProjects: withRecentProject(current.recentProjects, path),
      });
      setState({ settings: saved });
    } catch (error) {
      runtime.log({
        level: 'warn',
        scope: 'settings',
        message: '更新最近项目失败',
        detail: { error: describeError(error) },
      });
    }
  }

  async function saveProjectInternal(asNew: boolean): Promise<void> {
    const doc = store.getState().doc;
    setState({ saveStatus: 'saving', message: null });
    try {
      const existingPath = sessionStore.getState().projectPath;
      if (existingPath) {
        // 覆盖前先备份；备份失败只告警，不阻塞保存。
        const backup = await runtime.local
          .writeBackup(serializeProject(doc), doc.name)
          .catch((error: unknown) => ({
            supported: false,
            path: null,
            pruned: 0,
            reason: describeError(error),
          }));
        if (backup.supported && backup.path) {
          runtime.log({
            level: 'info',
            scope: 'project',
            message: '工程已备份',
            detail: { path: backup.path, pruned: backup.pruned },
          });
        } else if (!backup.supported && backup.reason) {
          runtime.log({
            level: 'warn',
            scope: 'project',
            message: '工程备份不可用',
            detail: { reason: backup.reason },
          });
        }
      }

      const text = serializeProject(doc);
      const result = asNew
        ? await runtime.saveProjectTextAs(text, `${doc.name}.vsproj`)
        : await runtime.saveProjectText(text, `${doc.name}.vsproj`);
      if (!result.saved) {
        setState({ saveStatus: 'dirty', message: '已取消保存' });
        return;
      }
      // 另存为后工程名跟随文件名，并把新名字写回同一文件，保证文件名与文件内容一致。
      const nextName = savedProjectName(result.name);
      if (result.path && nextName !== '' && nextName !== doc.name) {
        suppressDirty = true;
        try {
          store.getState().dispatch(renameProjectCommand(doc.name, nextName));
        } finally {
          suppressDirty = false;
        }
        const rewritten = await runtime
          .saveProjectText(serializeProject(store.getState().doc), result.name)
          .catch(() => null);
        if (rewritten && rewritten.saved) {
          runtime.log({
            level: 'info',
            scope: 'project',
            message: '工程名已随文件名更新',
            detail: { from: doc.name, to: nextName, path: rewritten.path },
          });
        }
      }
      setState({
        saveStatus: 'saved',
        projectPath: result.path,
        message: result.path ? `已保存：${result.path}` : `已保存并下载：${result.name}`,
      });
      if (autosaveTimer !== null) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      clearDraft();
      await rememberProject(result.path);
      runtime.log({
        level: 'info',
        scope: 'project',
        message: '工程已保存',
        detail: { name: result.name, path: result.path, asNew },
      });
    } catch (error) {
      setState({ saveStatus: 'error', message: `保存失败：${describeError(error)}` });
      runtime.log({
        level: 'error',
        scope: 'project',
        message: '工程保存失败',
        detail: { error: describeError(error) },
      });
    }
  }

  async function saveProject(): Promise<void> {
    await saveProjectInternal(false);
  }

  async function saveProjectAs(): Promise<void> {
    await saveProjectInternal(true);
  }

  function applyPickedProject(picked: PickedProjectFile): boolean {
    const parsed = parseProject(picked.text);
    if (!parsed.ok) {
      const detail = parsed.issues
        .slice(0, 3)
        .map((issue) => `${issue.path} ${issue.message}`)
        .join('；');
      setState({ message: `打开失败：${detail}` });
      runtime.log({
        level: 'error',
        scope: 'project',
        message: '工程文件校验失败',
        detail: { issues: parsed.issues },
      });
      return false;
    }

    suppressDirty = true;
    store.getState().loadDoc(parsed.doc);
    suppressDirty = false;
    engine.seek(0);
    clearDraft();
    setState({
      saveStatus: 'saved',
      projectPath: picked.path,
      message: `已打开：${picked.name}`,
      missingAssetIds: computeMissing(),
      recentOpen: false,
    });
    void rememberProject(picked.path);
    runtime.log({
      level: 'info',
      scope: 'project',
      message: '工程已打开',
      detail: { name: picked.name, path: picked.path, migrations: parsed.appliedMigrations },
    });
    return true;
  }

  async function openProject(): Promise<void> {
    let picked: PickedProjectFile | null;
    try {
      picked = await runtime.pickProjectFile();
    } catch (error) {
      setState({ message: `打开失败：${describeError(error)}` });
      return;
    }
    if (!picked) return;
    applyPickedProject(picked);
    await adoptProjectAssets();
  }

  async function openRecentProject(path: string): Promise<void> {
    try {
      const picked = await runtime.openProjectAt(path);
      if (!picked) {
        setState({ message: '当前运行时不支持按路径打开工程，请使用“打开”按钮' });
        return;
      }
      applyPickedProject(picked);
      await adoptProjectAssets();
    } catch (error) {
      setState({ message: `打开失败：${describeError(error)}` });
    }
  }

  function newProject(): void {
    suppressDirty = true;
    store.getState().loadDoc(createProject({ name: '未命名项目' }));
    suppressDirty = false;
    clearDraft();
    setState({
      saveStatus: 'dirty',
      projectPath: null,
      message: '已新建工程',
      missingAssetIds: [],
      recentOpen: false,
    });
  }

  function restoreDraft(): void {
    if (!pendingDraftText) return;
    const parsed = parseProject(pendingDraftText);
    if (!parsed.ok) {
      setState({ message: '草稿已损坏，无法恢复' });
      clearDraft();
      pendingDraftText = null;
      return;
    }
    suppressDirty = true;
    store.getState().loadDoc(parsed.doc);
    suppressDirty = false;
    pendingDraftText = null;
    setState({
      draft: null,
      saveStatus: 'dirty',
      message: '已恢复未保存的草稿，请另存为工程文件',
      missingAssetIds: computeMissing(),
    });
    void adoptProjectAssets();
  }

  function discardDraft(): void {
    clearDraft();
    pendingDraftText = null;
    setState({ message: '已忽略草稿' });
  }

  const DIRECTORY_LABELS: Record<SettingsDirectoryField, string> = {
    cacheDir: '缓存目录',
    modelDir: '模型目录',
    recoveryDir: '恢复目录',
    backupDir: '备份目录',
  };

  function openSettings(): void {
    setState({ settingsOpen: true, cacheMessage: null });
    void refreshModels();
  }

  function closeSettings(): void {
    setState({ settingsOpen: false });
  }

  async function updateSettings(patch: Partial<AppSettings>): Promise<void> {
    const current = sessionStore.getState().settings ?? normalizeSettings(null);
    try {
      const next = await runtime.local.saveSettings({ ...current, ...patch });
      autosaveDelayMs = next.autosaveIntervalMs;
      setState({ settings: next, message: '设置已保存' });
      runtime.log({
        level: 'info',
        scope: 'settings',
        message: '本地设置已更新',
        detail: { keys: Object.keys(patch) },
      });
    } catch (error) {
      setState({ message: `保存设置失败：${describeError(error)}` });
      runtime.log({
        level: 'error',
        scope: 'settings',
        message: '本地设置保存失败',
        detail: { error: describeError(error) },
      });
    }
  }

  async function pickSettingsDirectory(field: SettingsDirectoryField): Promise<void> {
    try {
      const picked = await runtime.pickDirectory(`选择${DIRECTORY_LABELS[field]}`);
      if (!picked) {
        if (runtime.kind === 'web') {
          setState({ message: '浏览器运行时不支持选择本地目录，请使用桌面端' });
        }
        return;
      }
      await updateSettings({ [field]: picked } as Partial<AppSettings>);
    } catch (error) {
      setState({ message: `选择目录失败：${describeError(error)}` });
    }
  }

  async function clearCache(): Promise<void> {
    try {
      const removed = await runtime.local.clearCache();
      setState({ cacheMessage: `已清理 ${removed} 个缓存文件` });
      runtime.log({ level: 'info', scope: 'cache', message: '缓存已清理', detail: { removed } });
    } catch (error) {
      setState({ cacheMessage: `清理缓存失败：${describeError(error)}` });
    }
  }

  async function refreshModels(): Promise<void> {
    try {
      const models = await runtime.local.listModels();
      setState({ modelEntries: models });
    } catch (error) {
      runtime.log({
        level: 'warn',
        scope: 'models',
        message: '读取模型目录失败',
        detail: { error: describeError(error) },
      });
      setState({ modelEntries: [] });
    }
  }

  function setRecentOpen(open: boolean): void {
    setState({ recentOpen: open });
  }

  function setExportOpen(open: boolean): void {
    if (!open && isExportActive(sessionStore.getState().exportState)) {
      setState({ message: '导出进行中，请先取消再关闭' });
      return;
    }
    setState({ exportOpen: open });
  }

  function exportBasename(path: string): string {
    const parts = path.split(/[\\/]/);
    return parts[parts.length - 1] ?? path;
  }

  /** 桌面端：走 Rust + FFmpeg 真实 MP4 导出（硬件优先，软件回退）。 */
  async function startMp4Export(): Promise<void> {
    const doc = store.getState().doc;
    const durationUs = projectDurationUs(doc);
    const preset = doc.exportPresets[0];
    const meta = {
      presetName: preset?.name ?? '默认预设',
      outputName: `${doc.name}.mp4`,
      container: 'mp4' as const,
      durationUs,
    };
    const failStart = (error: string): void => {
      setState({
        exportOpen: true,
        exportState: reduceExport(
          reduceExport(createExportState(), { type: 'start', meta, now: Date.now() }),
          { type: 'failed', error, now: Date.now() },
        ),
      });
    };

    if (durationUs <= 0) {
      failStart('时间线为空：没有可导出的内容');
      return;
    }
    if (!preset) {
      failStart('工程缺少导出预设');
      return;
    }

    let outputPath: string | null;
    try {
      outputPath = await runtime.pickExportPath(`${doc.name}.mp4`);
    } catch (error) {
      failStart(`选择输出路径失败：${describeError(error)}`);
      return;
    }
    if (!outputPath) {
      failStart('已取消导出（未选择输出路径）');
      return;
    }

    const { plan, warnings } = buildRenderPlan(doc, preset, outputPath);
    const outputName = exportBasename(outputPath);
    const started = reduceExport(createExportState(), {
      type: 'start',
      meta: { ...meta, outputName },
      now: Date.now(),
    });
    setState({ exportOpen: true, exportState: started });

    if (plan.layers.length === 0 && plan.audio.length === 0) {
      setState({
        exportState: reduceExport(started, {
          type: 'failed',
          error: '时间线没有可导出的内容（文字/字幕层暂未进入导出）',
          now: Date.now(),
        }),
      });
      return;
    }
    if (warnings.length > 0) {
      runtime.log({
        level: 'warn',
        scope: 'export',
        message: '导出计划存在未进入渲染的内容',
        detail: { warnings },
      });
    }

    mp4Exporting = true;
    try {
      const result = await runtime.exportMp4(plan, (event) => {
        const latest = sessionStore.getState().exportState;
        if (!isExportActive(latest)) return;
        if (event.stage === 'finalizing') {
          setState({ exportState: reduceExport(latest, { type: 'finalizing' }) });
          return;
        }
        if (event.outTimeUs !== null) {
          setState({
            exportState: reduceExport(latest, { type: 'progress', renderedUs: event.outTimeUs }),
          });
          return;
        }
        if (event.fps !== null) {
          setState({
            exportState: {
              ...latest,
              status: 'rendering',
              message: `正在渲染（${event.fps.toFixed(1)} fps）`,
            },
          });
        }
      });

      const latest = sessionStore.getState().exportState;
      const combinedWarnings = [...warnings, result.warning]
        .filter((item): item is string => Boolean(item))
        .join('；');
      setState({
        exportState: {
          ...reduceExport(latest, {
            type: 'completed',
            outputName,
            outputPath: result.outputPath,
            now: Date.now(),
          }),
          encoder: result.encoder,
          warning: combinedWarnings || null,
          outputBytes: result.sizeBytes,
        },
      });
      runtime.log({
        level: 'info',
        scope: 'export',
        message: 'MP4 导出完成',
        detail: {
          path: result.outputPath,
          encoder: result.encoder,
          sizeBytes: result.sizeBytes,
          elapsedMs: result.elapsedMs,
          verified: result.verified,
        },
      });
    } catch (error) {
      const message = describeError(error);
      const latest = sessionStore.getState().exportState;
      if (message.includes('EXPORT_CANCELED')) {
        if (isExportActive(latest)) {
          setState({ exportState: reduceExport(latest, { type: 'canceled', now: Date.now() }) });
        }
        return;
      }
      setState({
        exportState: reduceExport(isExportActive(latest) ? latest : started, {
          type: 'failed',
          error: message,
          now: Date.now(),
        }),
      });
      runtime.log({
        level: 'error',
        scope: 'export',
        message: 'MP4 导出失败',
        detail: { error: message },
      });
    } finally {
      mp4Exporting = false;
    }
  }

  async function startExport(): Promise<void> {
    const current = sessionStore.getState().exportState;
    if (isExportActive(current)) return;
    if (runtime.capabilities.ffmpeg) {
      await startMp4Export();
      return;
    }

    const doc = store.getState().doc;
    const durationUs = projectDurationUs(doc);
    const preset = doc.exportPresets[0];
    const outputName = `${doc.name}.webm`;
    let next = reduceExport(createExportState(), {
      type: 'start',
      meta: {
        presetName: preset?.name ?? '默认预设',
        outputName,
        container: 'webm',
        durationUs,
      },
      now: Date.now(),
    });

    const fail = (error: string): void => {
      setState({
        exportOpen: true,
        exportState: reduceExport(next, { type: 'failed', error, now: Date.now() }),
      });
    };

    if (durationUs <= 0) {
      fail('时间线为空：没有可导出的内容');
      return;
    }
    if (!runtime.capabilities.mediaRecorder) {
      fail('当前运行时不支持 MediaRecorder，无法导出视频');
      return;
    }
    if (!previewCanvas) {
      fail('预览画布未就绪，无法导出');
      return;
    }

    setState({ exportOpen: true, exportState: next });

    try {
      pausePlayback();
      store.getState().setPlayhead(0);
      await engine.prepareForExport();
      const recorder = new WebmRecorder({
        canvas: previewCanvas,
        fps: Math.max(1, Math.round(fpsAsNumber(activeSequence(doc).frameRate))),
        audioStream: engine.createExportAudioStream(),
        videoBitsPerSecond: preset?.bitRate.target,
      });
      exportRecorder = recorder;
      recorder.start();
      next = reduceExport(sessionStore.getState().exportState, { type: 'rendering' });
      setState({ exportState: next });
      lastProgressAt = 0;
      engine.start(0);
      store.getState().setPlaying(true);
      runtime.log({
        level: 'info',
        scope: 'export',
        message: '导出开始',
        detail: { outputName, durationUs, mimeType: recorder.mimeType },
      });
    } catch (error) {
      exportRecorder = null;
      fail(describeError(error));
      runtime.log({
        level: 'error',
        scope: 'export',
        message: '导出启动失败',
        detail: { error: describeError(error) },
      });
    }
  }

  async function finishExport(): Promise<void> {
    const recorder = exportRecorder;
    if (!recorder) return;
    exportRecorder = null;
    store.getState().setPlaying(false);

    const current = sessionStore.getState().exportState;
    setState({ exportState: reduceExport(current, { type: 'finalizing' }) });

    try {
      const blob = await recorder.stop();
      const result = await runtime.saveExportFile(blob, `${store.getState().doc.name}.webm`);
      const latest = sessionStore.getState().exportState;
      if (latest.status === 'canceled') return;
      setState({
        exportState: reduceExport(latest, {
          type: 'completed',
          outputName: result.name,
          outputPath: result.path,
          now: Date.now(),
        }),
      });
      runtime.log({
        level: 'info',
        scope: 'export',
        message: '导出完成',
        detail: { name: result.name, path: result.path, size: blob.size },
      });
    } catch (error) {
      const latest = sessionStore.getState().exportState;
      if (latest.status === 'canceled') return;
      setState({
        exportState: reduceExport(latest, {
          type: 'failed',
          error: describeError(error),
          now: Date.now(),
        }),
      });
      runtime.log({
        level: 'error',
        scope: 'export',
        message: '导出失败',
        detail: { error: describeError(error) },
      });
    }
  }

  function cancelExport(): void {
    const current = sessionStore.getState().exportState;
    if (!isExportActive(current)) return;
    if (mp4Exporting) {
      mp4Exporting = false;
      void runtime.cancelMp4Export().catch((error: unknown) =>
        runtime.log({
          level: 'warn',
          scope: 'export',
          message: '取消导出失败',
          detail: { error: describeError(error) },
        }),
      );
      setState({ exportState: reduceExport(current, { type: 'canceled', now: Date.now() }) });
      return;
    }
    exportRecorder?.cancel();
    exportRecorder = null;
    engine.pause();
    store.getState().setPlaying(false);
    setState({ exportState: reduceExport(current, { type: 'canceled', now: Date.now() }) });
  }

  return {
    store,
    runtime,
    state: sessionStore,
    engine,
    urls,
    attachPreviewCanvas(canvas) {
      previewCanvas = canvas;
    },
    seekTo,
    stopPlayback,
    stepFrame,
    setPreviewVolume,
    startPlayback,
    pausePlayback,
    togglePlayback() {
      if (engine.isPlaying) pausePlayback();
      else startPlayback();
    },
    async importMediaFromPicker() {
      try {
        const files = await runtime.pickMediaFiles();
        await importPickedFiles(files);
      } catch (error) {
        setState({ importing: false, importError: `选择媒体失败：${describeError(error)}` });
      }
    },
    async importDroppedFiles(files) {
      await importPickedFiles(runtime.adoptMediaFiles(files));
    },
    addAssetToTimeline,
    addAssetAt,
    addSticker,
    addTextClip,
    addSubtitleClip,
    importSrtFile,
    exportSubtitles,
    addFadeTransition,
    addWipeTransition,
    addDissolveTransition,
    removeTransition,
    removeAsset,
    relocateAsset,
    copySelectedClip,
    pasteClip,
    splitSelectedClip,
    deleteSelectedClip,
    saveProject,
    saveProjectAs,
    openProject,
    openRecentProject,
    newProject,
    restoreDraft,
    discardDraft,
    openSettings,
    closeSettings,
    updateSettings,
    pickSettingsDirectory,
    clearCache,
    refreshModels,
    setRecentOpen,
    setExportOpen,
    startExport,
    cancelExport,
    dismissMessage() {
      setState({ message: null });
    },
    dispose() {
      unsubscribe();
      if (autosaveTimer !== null) clearTimeout(autosaveTimer);
      for (const url of urls.values()) runtime.releaseMediaUrl(url);
      urls.clear();
      engine.dispose();
    },
  };
}
