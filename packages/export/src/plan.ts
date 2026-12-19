/**
 * 工程 → FFmpeg 渲染计划（纯函数）。
 * 只产出受控字段，不拼接命令行；FFmpeg 参数由 Rust 生成（ADR-03）。
 */

import {
  activeSequence,
  clampKeyframeValue,
  clampMaskKeyframeValue,
  findAsset,
  incomingCrossTransitionUs,
  isMaskKeyframeParam,
  isTransformKeyframeParam,
  normalizeTextAnimation,
  projectDurationUs,
  sortedPoints,
  type Clip,
  type ExportPreset,
  type ProjectDoc,
  type TextStyle,
  type Track,
  type Transition,
} from '@videostudio/core';
import type {
  RenderEffect,
  RenderPlan,
  RenderPlanAudio,
  RenderPlanLayer,
  RenderPlanMask,
  RenderMaskKeyframes,
  RenderTextSpec,
  RenderTransformKeyframes,
} from '@videostudio/runtime';

export interface RenderPlanResult {
  plan: RenderPlan;
  /** 未进入导出或可能失败的部分，必须展示给用户，不能静默丢层。 */
  warnings: string[];
}

function subtitleStyle(content: string): TextStyle {
  return {
    content,
    fontFamily: 'Microsoft YaHei',
    fontSizePx: 44,
    fontWeight: 600,
    color: '#ffffff',
    backgroundColor: null,
    align: 'center',
    lineHeight: 1.3,
    strokeColor: '#000000',
    strokeWidthPx: 3,
  };
}

function textSpecFor(clip: Clip): RenderTextSpec | null {
  const style =
    clip.kind === 'subtitle'
      ? (clip.text ?? (clip.subtitle ? subtitleStyle(clip.subtitle.text) : null))
      : clip.text;
  if (!style || style.content.trim() === '') return null;
  return {
    content: style.content,
    fontFamily: style.fontFamily,
    fontSizePx: style.fontSizePx,
    fontWeight: style.fontWeight,
    color: style.color,
    backgroundColor: style.backgroundColor,
    align: style.align,
    lineHeight: style.lineHeight,
    strokeColor: style.strokeColor,
    strokeWidthPx: style.strokeWidthPx,
    shadowColor: style.shadowColor ?? null,
    shadowOffsetPx: style.shadowOffsetPx ?? 0,
    animation: normalizeTextAnimation(style.animation),
  };
}

function effectsFor(clip: Clip): RenderEffect[] {
  return clip.effects
    .filter((effect) => effect.enabled)
    .map((effect) => ({ effectType: effect.effectType, params: { ...effect.params } }));
}

const KEYFRAME_FIELD: Record<string, keyof RenderTransformKeyframes> = {
  positionX: 'x',
  positionY: 'y',
  scale: 'scale',
  rotation: 'rotationDeg',
  opacity: 'opacity',
};

/** 关键帧时间改为相对图层起点（图层可能因转场提前 leadInUs 开始）。 */
function keyframesFor(clip: Clip, leadInUs: number): RenderTransformKeyframes | null {
  const result: RenderTransformKeyframes = {
    x: [],
    y: [],
    scale: [],
    rotationDeg: [],
    opacity: [],
  };
  let any = false;
  for (const track of clip.keyframes) {
    const param = track.param;
    if (!isTransformKeyframeParam(param)) continue;
    const points = sortedPoints(track).map((point) => ({
      tUs: point.tUs + leadInUs,
      value: clampKeyframeValue(param, point.value),
      interp: point.interp,
    }));
    if (points.length === 0) continue;
    result[KEYFRAME_FIELD[param]!] = points;
    any = true;
  }
  return any ? result : null;
}

interface FadeSpan {
  fadeInUs: number;
  fadeOutUs: number;
  wipeInUs: number;
  wipeOutUs: number;
}

interface TransitionTiming {
  /** 后段提前铺底的时长；片段末端不变。 */
  leadInUs: number;
  fades: FadeSpan;
  audioFadeInUs: number;
  audioFadeOutUs: number;
}

function transitionTimingFor(transitions: readonly Transition[], clip: Clip): TransitionTiming {
  const fades: FadeSpan = { fadeInUs: 0, fadeOutUs: 0, wipeInUs: 0, wipeOutUs: 0 };
  let audioFadeInUs = 0;
  let audioFadeOutUs = 0;

  for (const transition of transitions) {
    if (transition.toClipId !== clip.id && transition.fromClipId !== clip.id) continue;
    const durationUs = Math.min(transition.durationUs, clip.durationUs);

    if (transition.type === 'fade') {
      if (transition.toClipId === clip.id) {
        fades.fadeInUs = Math.max(fades.fadeInUs, durationUs);
        audioFadeInUs = Math.max(audioFadeInUs, durationUs);
      }
      if (transition.fromClipId === clip.id) {
        fades.fadeOutUs = Math.max(fades.fadeOutUs, durationUs);
        audioFadeOutUs = Math.max(audioFadeOutUs, durationUs);
      }
      continue;
    }

    if (transition.type === 'dissolve') {
      if (transition.fromClipId === clip.id) {
        fades.fadeOutUs = Math.max(fades.fadeOutUs, durationUs);
        audioFadeOutUs = Math.max(audioFadeOutUs, durationUs);
      }
      if (transition.toClipId === clip.id) {
        // 后段画面全程不透明并铺底，只在提前段做音频淡入。
        audioFadeInUs = Math.max(audioFadeInUs, Math.min(durationUs, clip.timelineStartUs));
      }
      continue;
    }

    if (transition.type === 'wipe' && transition.fromClipId === clip.id) {
      fades.wipeOutUs = Math.max(fades.wipeOutUs, durationUs);
    }
  }

  return {
    leadInUs: incomingCrossTransitionUs(transitions, clip),
    fades,
    audioFadeInUs,
    audioFadeOutUs,
  };
}

/** 首版支持的蒙版类型；其余类型明确告警，不静默丢蒙版。 */
const SUPPORTED_MASK_TYPES = new Set(['rectangle', 'ellipse', 'linear-gradient']);

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

const MASK_KEYFRAME_FIELD: Record<string, keyof RenderMaskKeyframes> = {
  positionX: 'x',
  positionY: 'y',
  sizeWidth: 'width',
  sizeHeight: 'height',
  rotation: 'rotationDeg',
  feather: 'feather',
  expansion: 'expansion',
  opacity: 'opacity',
};

/** 蒙版关键帧时间改为相对图层起点。 */
function maskKeyframesFor(mask: Clip['masks'][number], leadInUs: number): RenderMaskKeyframes | null {
  const result: RenderMaskKeyframes = {
    x: [],
    y: [],
    width: [],
    height: [],
    rotationDeg: [],
    feather: [],
    expansion: [],
    opacity: [],
  };
  let any = false;
  for (const track of mask.keyframes) {
    const param = track.param;
    if (!isMaskKeyframeParam(param)) continue;
    const points = sortedPoints(track).map((point) => ({
      tUs: point.tUs + leadInUs,
      value: clampMaskKeyframeValue(param, point.value),
      interp: point.interp,
    }));
    if (points.length === 0) continue;
    result[MASK_KEYFRAME_FIELD[param]!] = points;
    any = true;
  }
  return any ? result : null;
}

function masksFor(clip: Clip, warnings: string[], leadInUs: number): RenderPlanMask[] {
  const masks: RenderPlanMask[] = [];
  for (const mask of clip.masks) {
    if (!SUPPORTED_MASK_TYPES.has(mask.type)) {
      warnings.push(`片段「${clip.label}」的蒙版类型 ${mask.type} 暂不支持导出，已跳过`);
      continue;
    }
    masks.push({
      type: mask.type,
      points: mask.points.map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) })),
      position: { x: clamp01(mask.position.x), y: clamp01(mask.position.y) },
      size: { width: clamp01(mask.size.width), height: clamp01(mask.size.height) },
      rotationDeg: Number.isFinite(mask.rotationDeg) ? mask.rotationDeg : 0,
      feather: clamp01(mask.feather),
      expansion: Math.min(1, Math.max(-1, mask.expansion)),
      opacity: clamp01(mask.opacity),
      inverted: mask.inverted,
      keyframes: maskKeyframesFor(mask, leadInUs),
    });
  }
  return masks;
}

function layerFor(
  clip: Clip,
  assetKind: 'video' | 'image',
  path: string,
  timing: TransitionTiming,
  masks: RenderPlanMask[],
): RenderPlanLayer {
  return {
    kind: assetKind === 'image' ? 'image' : 'video',
    path,
    color: null,
    startUs: clip.timelineStartUs - timing.leadInUs,
    durationUs: clip.durationUs + timing.leadInUs,
    sourceInUs: clip.sourceInUs,
    speedNum: clip.speed.num,
    speedDen: clip.speed.den,
    fit: clip.fit,
    transform: { ...clip.transform },
    crop: clip.crop ? { ...clip.crop } : null,
    label: clip.label,
    text: null,
    effects: effectsFor(clip),
    transformKeyframes: keyframesFor(clip, timing.leadInUs),
    masks,
    ...timing.fades,
  };
}

function solidLayer(clip: Clip, timing: TransitionTiming): RenderPlanLayer {
  return {
    kind: 'solid',
    path: null,
    color: clip.color ?? '#000000',
    startUs: clip.timelineStartUs - timing.leadInUs,
    durationUs: clip.durationUs + timing.leadInUs,
    sourceInUs: 0,
    speedNum: 1,
    speedDen: 1,
    fit: clip.fit,
    transform: { ...clip.transform },
    crop: null,
    label: clip.label,
    text: null,
    effects: [],
    transformKeyframes: null,
    masks: [],
    ...timing.fades,
  };
}

function textLayer(clip: Clip, text: RenderTextSpec, timing: TransitionTiming): RenderPlanLayer {
  return {
    kind: 'text',
    path: null,
    color: null,
    startUs: clip.timelineStartUs - timing.leadInUs,
    durationUs: clip.durationUs + timing.leadInUs,
    sourceInUs: 0,
    speedNum: 1,
    speedDen: 1,
    fit: 'contain',
    transform: { ...clip.transform },
    crop: null,
    label: clip.label,
    text,
    effects: [],
    transformKeyframes: null,
    masks: [],
    ...timing.fades,
  };
}

function audioGain(track: Track, clip: Clip): number {
  return Math.max(0, Math.min(2, clip.volume * track.gain));
}

/** 从当前工程生成渲染计划；调用方负责提供最终输出路径。 */
export function buildRenderPlan(
  doc: ProjectDoc,
  preset: ExportPreset,
  outputPath: string,
): RenderPlanResult {
  const sequence = activeSequence(doc);
  const warnings: string[] = [];
  const tracks = [...sequence.tracks].sort((a, b) => a.index - b.index);
  const hasSolo = tracks.some((track) => track.solo);
  const layers: RenderPlanLayer[] = [];
  const audio: RenderPlanAudio[] = [];

  for (const track of tracks) {
    if (hasSolo && !track.solo) continue;
    // 隐藏只影响画面；音频是否导出由轨道静音/片段音量决定，与预览口径一致。
    if (track.hidden && track.kind !== 'audio') continue;
    if (track.muted && track.kind === 'audio') continue;
    const clips = [...track.clips].sort(
      (a, b) => a.timelineStartUs - b.timelineStartUs || a.layerOrder - b.layerOrder,
    );
    const trackLayers: { layer: RenderPlanLayer; cross: boolean; timelineStartUs: number }[] = [];

    for (const clip of clips) {
      const asset = clip.kind === 'media' ? findAsset(doc, clip.assetId) : null;
      const timing = transitionTimingFor(sequence.transitions, clip);
      const cross = sequence.transitions.some(
        (transition) =>
          (transition.type === 'dissolve' || transition.type === 'wipe') &&
          (transition.fromClipId === clip.id || transition.toClipId === clip.id),
      );

      if (clip.kind === 'text' || clip.kind === 'subtitle') {
        const text = textSpecFor(clip);
        if (!text) {
          warnings.push(`文字/字幕片段「${clip.label}」没有文本内容，已跳过`);
        } else if (track.kind !== 'audio') {
          trackLayers.push({
            layer: textLayer(clip, text, timing),
            cross,
            timelineStartUs: clip.timelineStartUs,
          });
        }
        continue;
      }
      if (clip.kind === 'adjustment') {
        warnings.push(`调整片段「${clip.label}」暂未进入 MP4 导出`);
        continue;
      }

      if (clip.kind === 'solid') {
        if (track.kind !== 'audio') {
          trackLayers.push({
            layer: solidLayer(clip, timing),
            cross,
            timelineStartUs: clip.timelineStartUs,
          });
        }
        continue;
      }

      if (clip.kind !== 'media') continue;
      if (!asset) {
        warnings.push(`片段「${clip.label}」引用的素材不存在，已跳过`);
        continue;
      }
      if (asset.missing) {
        warnings.push(`片段「${clip.label}」的素材文件缺失，已跳过`);
        continue;
      }
      if (asset.source.path === '') {
        warnings.push(`片段「${clip.label}」缺少素材路径，已跳过`);
        continue;
      }
      if (asset.source.pathKind === 'relative') {
        warnings.push(`片段「${clip.label}」使用相对路径，导出可能找不到文件`);
      }

      const wantsAudio =
        (track.kind === 'audio' || track.kind === 'video') &&
        !track.muted &&
        asset.probe?.audio !== null &&
        asset.probe?.audio !== undefined;

      if (track.kind !== 'audio' && asset.kind !== 'audio') {
        trackLayers.push({
          layer: layerFor(
            clip,
            asset.kind === 'image' ? 'image' : 'video',
            asset.source.path,
            timing,
            masksFor(clip, warnings, timing.leadInUs),
          ),
          cross,
          timelineStartUs: clip.timelineStartUs,
        });
      }

      if (wantsAudio) {
        const speed = clip.speed.num / clip.speed.den;
        if (speed < 0.5 || speed > 2) {
          warnings.push(
            `片段「${clip.label}」的倍速 ${speed.toFixed(2)}x 超出音频变速范围，音频按 0.5x~2x 夹取`,
          );
        }
        audio.push({
          path: asset.source.path,
          startUs: clip.timelineStartUs - timing.leadInUs,
          durationUs: clip.durationUs + timing.leadInUs,
          sourceInUs: clip.sourceInUs,
          speedNum: clip.speed.num,
          speedDen: clip.speed.den,
          volume: audioGain(track, clip),
          fadeInUs: timing.audioFadeInUs,
          fadeOutUs: timing.audioFadeOutUs,
        });
      }
    }

    // 与预览一致：连续交叉转场按 C → B → A 铺底，避免后添加片段盖住前段。
    trackLayers.sort((a, b) => {
      if (a.cross !== b.cross) return a.cross ? -1 : 1;
      return a.cross ? b.timelineStartUs - a.timelineStartUs : 0;
    });
    for (const entry of trackLayers) layers.push(entry.layer);
  }

  const plan: RenderPlan = {
    width: preset.width,
    height: preset.height,
    fpsNum: preset.frameRate.num,
    fpsDen: preset.frameRate.den,
    durationUs: projectDurationUs(doc),
    outputPath,
    audioSampleRate: preset.audioSampleRate,
    audioChannels: 2,
    background: sequence.backgroundColor,
    layers,
    audio,
    encoderPreference: preset.encoderPreference,
    videoBitrate: preset.bitRate.target,
    audioBitrate: preset.audioBitRate,
  };

  return { plan, warnings };
}
