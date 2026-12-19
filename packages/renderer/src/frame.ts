/**
 * 求值层：ProjectDoc + 时刻 → CompositionFrame。
 * 预览与导出共享同一份求值结果（见 docs/architecture.md ADR-007）。
 * 纯函数，不依赖 DOM 与 store。
 */

import {
  activeSequence,
  animatedMask,
  animatedTransform,
  hasTransformKeyframes,
  incomingCrossTransitionUs,
  textAnimationState,
  type Clip,
  type EffectInstance,
  type FitMode,
  type MaskInstance,
  type ProjectDoc,
  type TextStyle,
  type TextAnimationState,
  type Transform,
  type Transition,
  type Us,
} from '@videostudio/core';

export type FrameLayerKind = 'video' | 'image' | 'text' | 'solid';

export interface FrameLayer {
  clipId: string;
  trackId: string;
  trackIndex: number;
  kind: FrameLayerKind;
  assetId: string | null;
  transform: Transform;
  fit: FitMode;
  /** 相对源素材的时间（文字/纯色为片段内相对时间）。 */
  sourceTimeUs: Us;
  text: TextStyle | null;
  /** 文字入场/出场动画的当前状态；无动画为 null。 */
  textAnimation: TextAnimationState | null;
  color: string | null;
  /** 已启用与未启用的效果；渲染层只应用 enabled 项。 */
  effects: EffectInstance[];
  /** 蒙版按数组顺序取交集；渲染层只处理矩形/椭圆/线性渐变。 */
  masks: MaskInstance[];
  /** 叠加转场后的有效不透明度（0~1）。 */
  opacity: number;
  /** 擦除转场可见比例（0~1，1 表示完全显示）。 */
  wipeIn: number;
  wipeOut: number;
}

export interface AudioLayer {
  clipId: string;
  trackId: string;
  trackIndex: number;
  assetId: string;
  /** 片段音量 × 轨道增益。 */
  volume: number;
  muted: boolean;
  sourceTimeUs: Us;
}

export interface CompositionFrame {
  timeUs: Us;
  width: number;
  height: number;
  background: string;
  /** 绘制顺序：先绘制 index 小的轨道。 */
  layers: FrameLayer[];
  audio: AudioLayer[];
}

function clipEndUs(clip: Clip): Us {
  return clip.timelineStartUs + clip.durationUs;
}

export function isClipActive(clip: Clip, timeUs: Us, renderStartUs = clip.timelineStartUs): boolean {
  return timeUs >= renderStartUs && timeUs < clipEndUs(clip);
}

export function clipSourceTimeUs(clip: Clip, timeUs: Us, renderStartUs = clip.timelineStartUs): Us {
  const offset = Math.max(0, timeUs - renderStartUs);
  return clip.sourceInUs + Math.round((offset * clip.speed.num) / clip.speed.den);
}

/** 判断素材是否带音轨：图片一定没有；视频/音频在探测未知时按“可能有”处理。 */
function assetHasAudio(doc: ProjectDoc, assetId: string | null): boolean {
  if (!assetId) return false;
  const asset = doc.assets.find((item) => item.id === assetId);
  if (!asset) return false;
  if (asset.kind === 'image') return false;
  if (asset.kind === 'audio') return true;
  return asset.probe?.audio !== null;
}

/** 字幕片段没有独立样式时使用可读默认值（1080p 基准）。 */
export function defaultSubtitleStyle(content: string): TextStyle {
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
    shadowColor: '#000000',
    shadowOffsetPx: 2,
  };
}

function subtitleText(clip: Clip): TextStyle | null {
  if (!clip.subtitle) return null;
  return clip.text ?? defaultSubtitleStyle(clip.subtitle.text);
}

/** 淡入淡出与溶解的画面系数；溶解后段提前铺底，自身不再淡入。 */
function transitionFactor(transitions: readonly Transition[], clip: Clip, timeUs: Us): number {
  let factor = 1;
  for (const transition of transitions) {
    if (transition.type === 'fade' && transition.toClipId === clip.id) {
      const elapsed = timeUs - clip.timelineStartUs;
      if (elapsed < transition.durationUs) {
        factor = Math.min(factor, Math.max(0, elapsed / transition.durationUs));
      }
    }
    if (
      (transition.type === 'fade' || transition.type === 'dissolve') &&
      transition.fromClipId === clip.id
    ) {
      const remaining = clip.timelineStartUs + clip.durationUs - timeUs;
      if (remaining < transition.durationUs) {
        factor = Math.min(factor, Math.max(0, remaining / transition.durationUs));
      }
    }
  }
  return Math.min(1, Math.max(0, factor));
}

/** 预览音量与导出 afade 对齐：淡入淡出/溶解做交叉音量变化，擦除保持原音量。 */
function audioTransitionFactor(
  transitions: readonly Transition[],
  clip: Clip,
  timeUs: Us,
  renderStartUs: Us,
): number {
  let factor = transitionFactor(transitions, clip, timeUs);
  for (const transition of transitions) {
    if (transition.type !== 'dissolve' || transition.toClipId !== clip.id) continue;
    const elapsed = timeUs - renderStartUs;
    if (elapsed < transition.durationUs) {
      factor = Math.min(factor, Math.max(0, elapsed / transition.durationUs));
    }
  }
  return Math.min(1, Math.max(0, factor));
}

/** 交叉擦除：后段提前铺底，前段尾段向右收缩并露出后段。 */
function wipeReveal(
  transitions: readonly Transition[],
  clip: Clip,
  timeUs: Us,
): { wipeIn: number; wipeOut: number } {
  const wipeIn = 1;
  let wipeOut = 1;
  for (const transition of transitions) {
    if (transition.type !== 'wipe' || transition.fromClipId !== clip.id) continue;
    const remaining = clip.timelineStartUs + clip.durationUs - timeUs;
    wipeOut = Math.min(wipeOut, Math.max(0, Math.min(1, remaining / transition.durationUs)));
  }
  return { wipeIn, wipeOut };
}

export function evaluateFrame(doc: ProjectDoc, timeUs: Us): CompositionFrame {
  const sequence = activeSequence(doc);
  const layers: FrameLayer[] = [];
  const audio: AudioLayer[] = [];
  const tracks = [...sequence.tracks].sort((a, b) => a.index - b.index);
  const hasSolo = tracks.some((track) => track.solo);

  for (const track of tracks) {
    // 独奏口径与导出计划保持一致：存在独奏轨时，其余轨道完全不参与预览。
    if (hasSolo && !track.solo) continue;
    if (track.kind !== 'audio' && track.hidden) continue;
    const clips = [...track.clips].sort(
      (a, b) => a.timelineStartUs - b.timelineStartUs || a.layerOrder - b.layerOrder,
    );
    const trackLayers: { layer: FrameLayer; cross: boolean; timelineStartUs: Us }[] = [];

    for (const clip of clips) {
      const leadInUs = incomingCrossTransitionUs(sequence.transitions, clip);
      const cross = sequence.transitions.some(
        (transition) =>
          (transition.type === 'dissolve' || transition.type === 'wipe') &&
          (transition.fromClipId === clip.id || transition.toClipId === clip.id),
      );
      const renderStartUs = clip.timelineStartUs - leadInUs;
      if (!isClipActive(clip, timeUs, renderStartUs)) continue;
      const sourceTimeUs = clipSourceTimeUs(clip, timeUs, renderStartUs);
      // 关键帧时间相对片段起点；转场提前段夹在 0，保持首帧值。
      const keyframeTimeUs = Math.max(0, Math.min(clip.durationUs, timeUs - clip.timelineStartUs));
      const animated = clip.kind === 'media' && hasTransformKeyframes(clip);
      const transform = animated ? animatedTransform(clip, keyframeTimeUs) : clip.transform;
      const text = clip.kind === 'subtitle' ? subtitleText(clip) : clip.text;

      if (track.kind !== 'audio') {
        const asset = clip.assetId
          ? (doc.assets.find((item) => item.id === clip.assetId) ?? null)
          : null;
        const kind: FrameLayerKind =
          clip.kind === 'subtitle'
            ? 'text'
            : clip.kind === 'text' || clip.text
              ? 'text'
              : clip.kind === 'solid'
                ? 'solid'
                : asset?.kind === 'image'
                  ? 'image'
                  : 'video';
        trackLayers.push({
          cross,
          timelineStartUs: clip.timelineStartUs,
          layer: {
            clipId: clip.id,
            trackId: track.id,
            trackIndex: track.index,
            kind,
            assetId: clip.assetId,
            transform,
            fit: clip.fit,
            opacity: transform.opacity * transitionFactor(sequence.transitions, clip, timeUs),
            ...wipeReveal(sequence.transitions, clip, timeUs),
            sourceTimeUs,
            text,
            textAnimation: text?.animation
              ? textAnimationState(text.animation, keyframeTimeUs, clip.durationUs)
              : null,
            color: clip.color,
            effects: clip.effects,
            masks: clip.masks.map((mask) => animatedMask(mask, keyframeTimeUs)),
          },
        });
      }

      if (clip.assetId && assetHasAudio(doc, clip.assetId)) {
        if (track.kind === 'audio' || track.kind === 'video') {
          audio.push({
            clipId: clip.id,
            trackId: track.id,
            trackIndex: track.index,
            assetId: clip.assetId,
            volume:
              clip.volume *
              track.gain *
              audioTransitionFactor(sequence.transitions, clip, timeUs, renderStartUs),
            muted: track.muted,
            sourceTimeUs,
          });
        }
      }
    }

    // 连续交叉转场按时间倒序铺底：C → B → A，保证每对相邻片段都是后段在下。
    trackLayers.sort((a, b) => {
      if (a.cross !== b.cross) return a.cross ? -1 : 1;
      return a.cross ? b.timelineStartUs - a.timelineStartUs : 0;
    });
    for (const entry of trackLayers) layers.push(entry.layer);
  }

  return {
    timeUs,
    width: sequence.width,
    height: sequence.height,
    background: sequence.backgroundColor,
    layers,
    audio,
  };
}
