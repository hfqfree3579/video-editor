/**
 * 统一工程模型（schemaVersion = 2）。
 * 字段语义详见 docs/PROJECT_MODEL.md；v1 → v2 迁移见 migrations.ts。
 *
 * v2 变化要点：
 * - 画布/帧率/音频/轨道移入 Sequence，顶层保留 assets 与导出预设；
 * - Clip 增加裁切、蒙版、速度曲线、音频自动化、AI 蒙版引用与字幕载荷；
 * - 顶层增加工程级 settings 与最近 AI 任务列表（阶段 3 使用）。
 */

import { newId } from './ids.js';
import type { TextAnimation } from './text-animation.js';
import { FPS, type Rational, type Us } from './time.js';

export const SCHEMA_VERSION = 2;
export const PROJECT_FILE_KIND = 'videostudio-project';
export const APP_VERSION = '0.2.0';

export type AssetKind = 'video' | 'audio' | 'image';
export type TrackKind = 'video' | 'audio' | 'text' | 'subtitle' | 'adjustment';
export type ClipKind = 'media' | 'text' | 'subtitle' | 'solid' | 'adjustment';
export type FitMode = 'contain' | 'cover' | 'fill';
export type SourcePathKind = 'relative' | 'absolute';
export type PreviewQuality = 'full' | 'half' | 'quarter';

/** 效果类型白名单：未列出的类型在加载时判定为非法，避免渲染层静默丢弃。 */
export const SUPPORTED_EFFECT_TYPES = [
  'brightness',
  'contrast',
  'saturation',
  'temperature',
  'blur',
  'chroma-key',
] as const;

/** 蒙版类型白名单。 */
export const MASK_KINDS = [
  'rectangle',
  'ellipse',
  'polygon',
  'bezier',
  'linear-gradient',
  'ai-alpha',
] as const;

export type MaskKind = (typeof MASK_KINDS)[number];

export interface VideoProbe {
  codec: string | null;
  width: number | null;
  height: number | null;
  frameRate: Rational | null;
  rotation: 0 | 90 | 180 | 270;
  pixelFormat: string | null;
}

export interface AudioProbe {
  codec: string | null;
  sampleRate: number | null;
  channels: number | null;
  bitRate: number | null;
}

export interface MediaProbe {
  container: string | null;
  video: VideoProbe | null;
  audio: AudioProbe | null;
}

export interface MediaSource {
  type: 'file' | 'url';
  pathKind: SourcePathKind;
  path: string;
}

export interface MediaAsset {
  id: string;
  kind: AssetKind;
  name: string;
  source: MediaSource;
  /** 图片为 null；视频/音频为真实探测时长，缺失时保留原值。 */
  durationUs: Us | null;
  probe: MediaProbe | null;
  thumbnail: { frameUs: Us; cacheKey: string } | null;
  waveform: { peaksKey: string; sampleRate: number } | null;
  proxy: { path: string; width: number; height: number } | null;
  hash: string | null;
  colorSpace: string | null;
  importedAt: string;
  /** 运行时检测到的缺失状态；打开工程时若路径失效会标记为 true。 */
  missing: boolean;
}

export interface Transform {
  /** 图层中心在画布中的归一化坐标（0~1）。 */
  x: number;
  y: number;
  scale: number;
  rotationDeg: number;
  opacity: number;
}

export interface Crop {
  /** 四边裁切比例（0~1），四边之和必须小于 1。 */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface TextStyle {
  content: string;
  fontFamily: string;
  /** 以 1080p 画布为基准的像素字号。 */
  fontSizePx: number;
  fontWeight: number;
  color: string;
  backgroundColor: string | null;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  strokeColor: string | null;
  strokeWidthPx: number;
  /** 文字阴影颜色；null 表示无阴影。 */
  shadowColor?: string | null;
  /** 阴影偏移（1080p 基准像素），不做模糊以保证预览/导出一致。 */
  shadowOffsetPx?: number;
  /** 入场/出场动画；缺省或不配置表示无动画。 */
  animation?: TextAnimation | null;
}

export type InterpolationKind = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'bezier';

export interface KeyframePoint {
  tUs: Us;
  value: number;
  interp: InterpolationKind;
  handles?: [number, number, number, number];
}

export interface KeyframeTrack {
  param: string;
  points: KeyframePoint[];
}

export interface EffectInstance {
  id: string;
  effectType: string;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
}

export interface SpeedPoint {
  /** 片段内相对时间。 */
  tUs: Us;
  speed: Rational;
}

export interface AutomationPoint {
  tUs: Us;
  value: number;
  interp: InterpolationKind;
}

export interface MaskPoint {
  x: number;
  y: number;
}

export interface AIMaskRef {
  assetId: string;
  mode: 'alpha-video' | 'mask-video';
}

export interface MaskInstance {
  id: string;
  type: MaskKind;
  /** 归一化坐标（0~1）。 */
  points: MaskPoint[];
  position: { x: number; y: number };
  size: { width: number; height: number };
  rotationDeg: number;
  feather: number;
  expansion: number;
  opacity: number;
  inverted: boolean;
  keyframes: KeyframeTrack[];
  aiMaskRef: AIMaskRef | null;
}

export interface SubtitlePayload {
  text: string;
  language: string;
  source: 'manual' | 'ai';
  confidence: number | null;
}

export interface Clip {
  id: string;
  kind: ClipKind;
  assetId: string | null;
  timelineStartUs: Us;
  durationUs: Us;
  sourceInUs: Us;
  speed: Rational;
  speedCurve: SpeedPoint[];
  volume: number;
  fit: FitMode;
  transform: Transform;
  crop: Crop | null;
  /** 同轨/跨轨叠加顺序，默认 0；首版渲染按轨道 index + layerOrder 排序。 */
  layerOrder: number;
  text: TextStyle | null;
  subtitle: SubtitlePayload | null;
  color: string | null;
  effects: EffectInstance[];
  masks: MaskInstance[];
  keyframes: KeyframeTrack[];
  audioAutomation: AutomationPoint[];
  aiMask: AIMaskRef | null;
  label: string;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  /** 越小越底层，越小越先绘制。 */
  index: number;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  hidden: boolean;
  height: number;
  gain: number;
  clips: Clip[];
}

export interface Marker {
  id: string;
  timeUs: Us;
  label: string;
  color: string;
}

export type TransitionKind = 'fade' | 'wipe' | 'dissolve';

export interface Transition {
  id: string;
  type: TransitionKind;
  durationUs: Us;
  params: Record<string, number | string | boolean>;
  fromClipId: string;
  toClipId: string;
  alignment: 'center';
}

/** 交叉转场的后段提前量；只改变渲染区间，不移动时间轴片段。 */
export function incomingCrossTransitionUs(transitions: readonly Transition[], clip: Clip): Us {
  let leadInUs = 0;
  for (const transition of transitions) {
    if (transition.toClipId !== clip.id) continue;
    if (transition.type !== 'dissolve' && transition.type !== 'wipe') continue;
    leadInUs = Math.max(leadInUs, transition.durationUs);
  }
  return Math.min(leadInUs, clip.durationUs, clip.timelineStartUs);
}

export interface Sequence {
  id: string;
  name: string;
  width: number;
  height: number;
  frameRate: Rational;
  audio: { sampleRate: number; channels: 1 | 2 };
  backgroundColor: string;
  tracks: Track[];
  markers: Marker[];
  transitions: Transition[];
}

export interface ExportPreset {
  id: string;
  name: string;
  container: 'mp4';
  videoCodec: 'h264';
  encoderPreference: 'auto' | 'hardware' | 'software';
  width: number;
  height: number;
  frameRate: Rational;
  bitRate: { mode: 'cbr' | 'vbr'; target: number; max: number };
  audioCodec: 'aac';
  audioBitRate: number;
  audioSampleRate: number;
  pixelFormat: 'yuv420p';
  subtitlesBurned: boolean;
}

export interface ProjectSettings {
  previewQuality: PreviewQuality;
  proxyEnabled: boolean;
  subtitleLanguage: string;
}

export type AIJobType = 'segmentation' | 'asr' | 'model-download';
export type AIJobStatus =
  'queued' | 'preparing' | 'running' | 'finalizing' | 'completed' | 'failed' | 'canceled';

export interface AIJob {
  id: string;
  type: AIJobType;
  status: AIJobStatus;
  /** 0~1；未知时为 null。 */
  progress: number | null;
  target: { clipId: string | null; assetId: string | null };
  modelId: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  outputs: string[];
}

export interface ProjectDoc {
  schemaVersion: number;
  kind: typeof PROJECT_FILE_KIND;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  appVersion: string;
  sequences: Sequence[];
  assets: MediaAsset[];
  exportPresets: ExportPreset[];
  aiJobs: AIJob[];
  settings: ProjectSettings;
  extra: Record<string, unknown>;
}

export interface CreateProjectOptions {
  name?: string;
  width?: number;
  height?: number;
  frameRate?: Rational;
  sampleRate?: number;
  channels?: 1 | 2;
}

export function createTransform(): Transform {
  return { x: 0.5, y: 0.5, scale: 1, rotationDeg: 0, opacity: 1 };
}

export interface CreateMediaAssetInput {
  kind: AssetKind;
  name: string;
  /** Web 端无真实路径时写入文件名，仅用于展示，不参与文件访问。 */
  path: string;
  pathKind?: SourcePathKind;
  durationUs: Us | null;
  probe: MediaProbe | null;
}

/** 素材条目工厂：只接受真实探测结果，缺失字段必须显式传 null。 */
export function createMediaAsset(input: CreateMediaAssetInput): MediaAsset {
  return {
    id: newId('ast'),
    kind: input.kind,
    name: input.name,
    source: {
      type: 'file',
      pathKind: input.pathKind ?? 'absolute',
      path: input.path,
    },
    durationUs: input.durationUs,
    probe: input.probe,
    thumbnail: null,
    waveform: null,
    proxy: null,
    hash: null,
    colorSpace: null,
    importedAt: new Date().toISOString(),
    missing: false,
  };
}

export function createClip(partial: Partial<Clip> & { timelineStartUs: Us; durationUs: Us }): Clip {
  return {
    id: newId('clp'),
    kind: 'media',
    assetId: null,
    sourceInUs: 0,
    speed: { num: 1, den: 1 },
    speedCurve: [],
    volume: 1,
    fit: 'contain',
    transform: createTransform(),
    crop: null,
    layerOrder: 0,
    text: null,
    subtitle: null,
    color: null,
    effects: [],
    masks: [],
    keyframes: [],
    audioAutomation: [],
    aiMask: null,
    label: '片段',
    ...partial,
  };
}

const TRACK_LABELS: Record<TrackKind, string> = {
  video: '视频',
  audio: '音频',
  text: '文字',
  subtitle: '字幕',
  adjustment: '调整',
};

export function createTrack(kind: TrackKind, index: number, name?: string): Track {
  return {
    id: newId('trk'),
    kind,
    name: name ?? `${TRACK_LABELS[kind]} ${index + 1}`,
    index,
    muted: false,
    solo: false,
    locked: false,
    hidden: false,
    height: kind === 'video' ? 64 : kind === 'audio' ? 48 : 40,
    gain: 1,
    clips: [],
  };
}

export function createDefaultExportPreset(frameRate: Rational = FPS.NTSC_29_97): ExportPreset {
  return {
    id: newId('pre'),
    name: 'MP4 · 1080p',
    container: 'mp4',
    videoCodec: 'h264',
    encoderPreference: 'auto',
    width: 1920,
    height: 1080,
    frameRate,
    bitRate: { mode: 'vbr', target: 8_000_000, max: 12_000_000 },
    audioCodec: 'aac',
    audioBitRate: 128_000,
    audioSampleRate: 48_000,
    pixelFormat: 'yuv420p',
    subtitlesBurned: false,
  };
}

export function createProjectSettings(): ProjectSettings {
  return { previewQuality: 'full', proxyEnabled: false, subtitleLanguage: 'zh-CN' };
}

export function createSequence(options: CreateProjectOptions = {}): Sequence {
  return {
    id: newId('seq'),
    name: '主序列',
    width: options.width ?? 1920,
    height: options.height ?? 1080,
    frameRate: options.frameRate ?? FPS.NTSC_29_97,
    audio: {
      sampleRate: options.sampleRate ?? 48_000,
      channels: options.channels ?? 2,
    },
    backgroundColor: '#000000',
    tracks: [createTrack('video', 0), createTrack('audio', 1)],
    markers: [],
    transitions: [],
  };
}

export function createProject(options: CreateProjectOptions = {}): ProjectDoc {
  const now = new Date().toISOString();
  const frameRate = options.frameRate ?? FPS.NTSC_29_97;
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: PROJECT_FILE_KIND,
    id: newId('prj'),
    name: options.name ?? '未命名项目',
    createdAt: now,
    updatedAt: now,
    appVersion: APP_VERSION,
    sequences: [createSequence({ ...options, frameRate })],
    assets: [],
    exportPresets: [createDefaultExportPreset(frameRate)],
    aiJobs: [],
    settings: createProjectSettings(),
    extra: {},
  };
}

/** 当前编辑的序列：首版固定为第一条。缺序列属于文档非法，直接抛出可读错误。 */
export function activeSequence(doc: ProjectDoc): Sequence {
  const sequence = doc.sequences[0];
  if (!sequence) throw new Error('工程缺少序列（sequences 为空）');
  return sequence;
}

/** 以不可变方式更新当前序列。 */
export function updateActiveSequence(
  doc: ProjectDoc,
  updater: (sequence: Sequence) => Sequence,
): ProjectDoc {
  const [first, ...rest] = doc.sequences;
  if (!first) return doc;
  return { ...doc, sequences: [updater(first), ...rest] };
}

/** 序列时长 = 该序列所有轨道片段结束时刻的最大值。 */
export function sequenceDurationUs(sequence: Sequence): Us {
  let max = 0;
  for (const track of sequence.tracks) {
    for (const clip of track.clips) {
      const end = clip.timelineStartUs + clip.durationUs;
      if (end > max) max = end;
    }
  }
  return max;
}

/** 工程时长：首版取当前序列时长。 */
export function projectDurationUs(doc: ProjectDoc): Us {
  return sequenceDurationUs(activeSequence(doc));
}

export function findAsset(doc: ProjectDoc, assetId: string | null): MediaAsset | null {
  if (!assetId) return null;
  return doc.assets.find((asset) => asset.id === assetId) ?? null;
}

export function findSequence(doc: ProjectDoc, sequenceId: string): Sequence | null {
  return doc.sequences.find((sequence) => sequence.id === sequenceId) ?? null;
}

export function findClip(doc: ProjectDoc, clipId: string): { track: Track; clip: Clip } | null {
  for (const sequence of doc.sequences) {
    for (const track of sequence.tracks) {
      const clip = track.clips.find((item) => item.id === clipId);
      if (clip) return { track, clip };
    }
  }
  return null;
}

/** 片段占用的源素材时长（考虑倍速），用于校验入点越界。 */
export function sourceSpanUs(clip: Clip): Us {
  return Math.round((clip.durationUs * clip.speed.num) / clip.speed.den);
}
