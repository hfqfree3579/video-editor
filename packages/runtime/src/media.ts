/**
 * FFmpeg / ffprobe 媒体服务契约（与 Rust `apps/desktop/src-tauri/src/media.rs` 对应）。
 * Web 端不具备这些能力，RuntimeAdapter 实现返回 null 或抛出可读错误。
 */

export interface MediaRational {
  num: number;
  den: number;
}

export interface MediaVideoProbe {
  codec: string | null;
  width: number | null;
  height: number | null;
  frameRate: MediaRational | null;
  rotation: number;
  pixelFormat: string | null;
}

export interface MediaAudioProbe {
  codec: string | null;
  sampleRate: number | null;
  channels: number | null;
  bitRate: number | null;
}

export interface MediaProbeResult {
  durationUs: number;
  container: string | null;
  video: MediaVideoProbe | null;
  audio: MediaAudioProbe | null;
}

export interface EncoderInfo {
  h264Mf: boolean;
  libopenh264: boolean;
  aac: boolean;
  ffmpegVersion: string;
  licenseNote: string;
}

export interface RenderPlanCrop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface RenderPlanTransform {
  x: number;
  y: number;
  scale: number;
  rotationDeg: number;
  opacity: number;
}

export type RenderLayerKind = 'video' | 'image' | 'solid' | 'text';

export interface RenderTextSpec {
  content: string;
  fontFamily: string;
  fontSizePx: number;
  fontWeight: number;
  color: string;
  backgroundColor: string | null;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  strokeColor: string | null;
  strokeWidthPx: number;
  shadowColor: string | null;
  shadowOffsetPx: number;
}

export interface RenderEffect {
  effectType: string;
  params: Record<string, number | string | boolean>;
}

export interface RenderPlanLayer {
  kind: RenderLayerKind;
  path: string | null;
  color: string | null;
  startUs: number;
  durationUs: number;
  sourceInUs: number;
  speedNum: number;
  speedDen: number;
  fit: string;
  transform: RenderPlanTransform;
  crop: RenderPlanCrop | null;
  label: string;
  /** 文字/字幕图层内容；媒体层为 null。 */
  text: RenderTextSpec | null;
  effects: RenderEffect[];
  fadeInUs: number;
  fadeOutUs: number;
  /** 擦除转场：入/出阶段时长（0 表示无）。 */
  wipeInUs: number;
  wipeOutUs: number;
}

export interface RenderPlanAudio {
  path: string;
  startUs: number;
  durationUs: number;
  sourceInUs: number;
  speedNum: number;
  speedDen: number;
  volume: number;
  fadeInUs: number;
  fadeOutUs: number;
}

export interface RenderPlan {
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  durationUs: number;
  outputPath: string;
  audioSampleRate: number;
  audioChannels: number;
  background: string;
  layers: RenderPlanLayer[];
  audio: RenderPlanAudio[];
  encoderPreference: 'auto' | 'hardware' | 'software';
  videoBitrate: number;
  audioBitrate: number;
}

export type ExportStage = 'starting' | 'encoding' | 'finalizing';

export interface ExportProgressEvent {
  stage: ExportStage;
  progress: number | null;
  outTimeUs: number | null;
  fps: number | null;
  message: string | null;
}

export interface Mp4ExportResult {
  outputPath: string;
  encoder: string;
  sizeBytes: number;
  elapsedMs: number;
  verified: MediaProbeResult | null;
  warning: string | null;
}
