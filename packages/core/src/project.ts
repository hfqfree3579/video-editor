/**
 * 统一工程模型（schemaVersion = 1）。
 * 字段语义详见 docs/project-format.md。
 */

import { newId } from './ids.js';
import { FPS, type Rational, type Us } from './time.js';

export const SCHEMA_VERSION = 1;
export const PROJECT_FILE_KIND = 'videostudio-project';
export const APP_VERSION = '0.1.0';

export type AssetKind = 'video' | 'audio' | 'image';
export type TrackKind = 'video' | 'audio';
export type ClipKind = 'media' | 'text' | 'solid';
export type FitMode = 'contain' | 'cover' | 'fill';
export type SourcePathKind = 'relative' | 'absolute';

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
  proxy: { path: string; width: number; height: number } | null;
  hash: string | null;
  importedAt: string;
  missing?: boolean;
}

export interface Transform {
  /** 图层中心在画布中的归一化坐标（0~1）。 */
  x: number;
  y: number;
  scale: number;
  rotationDeg: number;
  opacity: number;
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

export interface Clip {
  id: string;
  kind: ClipKind;
  assetId: string | null;
  timelineStartUs: Us;
  durationUs: Us;
  sourceInUs: Us;
  speed: Rational;
  volume: number;
  fit: FitMode;
  transform: Transform;
  text: TextStyle | null;
  color: string | null;
  effects: EffectInstance[];
  keyframes: KeyframeTrack[];
  label: string;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  /** 越小越底层，越小越先绘制。 */
  index: number;
  muted: boolean;
  locked: boolean;
  hidden: boolean;
  height: number;
  gain: number;
  clips: Clip[];
}

export interface ExportPreset {
  id: string;
  name: string;
  container: 'mp4';
  videoCodec: 'h264';
  width: number;
  height: number;
  frameRate: Rational;
  bitRate: { mode: 'cbr' | 'vbr'; target: number; max: number };
  audioCodec: 'aac';
  audioBitRate: number;
  audioSampleRate: number;
  pixelFormat: 'yuv420p';
}

export interface CanvasSettings {
  width: number;
  height: number;
  backgroundColor: string;
}

export interface ProjectDoc {
  schemaVersion: number;
  kind: typeof PROJECT_FILE_KIND;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  appVersion: string;
  canvas: CanvasSettings;
  frameRate: Rational;
  audio: { sampleRate: number; channels: 1 | 2 };
  assets: MediaAsset[];
  tracks: Track[];
  exportPresets: ExportPreset[];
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

export function createClip(partial: Partial<Clip> & { timelineStartUs: Us; durationUs: Us }): Clip {
  return {
    id: newId('clp'),
    kind: 'media',
    assetId: null,
    sourceInUs: 0,
    speed: { num: 1, den: 1 },
    volume: 1,
    fit: 'contain',
    transform: createTransform(),
    text: null,
    color: null,
    effects: [],
    keyframes: [],
    label: '片段',
    ...partial,
  };
}

export function createTrack(kind: TrackKind, index: number, name?: string): Track {
  return {
    id: newId('trk'),
    kind,
    name: name ?? (kind === 'video' ? `视频 ${index + 1}` : `音频 ${index + 1}`),
    index,
    muted: false,
    locked: false,
    hidden: false,
    height: kind === 'video' ? 64 : 48,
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
    width: 1920,
    height: 1080,
    frameRate,
    bitRate: { mode: 'vbr', target: 8_000_000, max: 12_000_000 },
    audioCodec: 'aac',
    audioBitRate: 128_000,
    audioSampleRate: 48_000,
    pixelFormat: 'yuv420p',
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
    canvas: {
      width: options.width ?? 1920,
      height: options.height ?? 1080,
      backgroundColor: '#000000',
    },
    frameRate,
    audio: {
      sampleRate: options.sampleRate ?? 48_000,
      channels: options.channels ?? 2,
    },
    assets: [],
    tracks: [createTrack('video', 0), createTrack('audio', 1)],
    exportPresets: [createDefaultExportPreset(frameRate)],
    extra: {},
  };
}

/** 时间线总时长 = 所有轨道片段结束时刻的最大值。 */
export function projectDurationUs(doc: ProjectDoc): Us {
  let max = 0;
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      const end = clip.timelineStartUs + clip.durationUs;
      if (end > max) max = end;
    }
  }
  return max;
}

export function findAsset(doc: ProjectDoc, assetId: string | null): MediaAsset | null {
  if (!assetId) return null;
  return doc.assets.find((asset) => asset.id === assetId) ?? null;
}

export function findClip(
  doc: ProjectDoc,
  clipId: string,
): { track: Track; clip: Clip } | null {
  for (const track of doc.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return { track, clip };
  }
  return null;
}

/** 片段占用的源素材时长（考虑倍速），用于校验入点越界。 */
export function sourceSpanUs(clip: Clip): Us {
  return Math.round((clip.durationUs * clip.speed.num) / clip.speed.den);
}
