/**
 * 时间轴布局纯函数：片段定位、重叠判定、吸附、裁剪与分割取值。
 * 约束：不依赖 DOM / store / React，所有时间均为整数微秒。
 */

import {
  activeSequence,
  type Clip,
  type ProjectDoc,
  type Track,
  type TrackKind,
  type Us,
} from '@videostudio/core';

export interface TimeRange {
  startUs: Us;
  endUs: Us;
}

export function clipEndUs(clip: Clip): Us {
  return clip.timelineStartUs + clip.durationUs;
}

export function clipRange(clip: Clip): TimeRange {
  return { startUs: clip.timelineStartUs, endUs: clipEndUs(clip) };
}

export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.startUs < b.endUs && b.startUs < a.endUs;
}

export function sortClips(clips: readonly Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
}

export function findTrack(doc: ProjectDoc, trackId: string): Track | null {
  return activeSequence(doc).tracks.find((track) => track.id === trackId) ?? null;
}

export function tracksOfKind(doc: ProjectDoc, kind: TrackKind): Track[] {
  return activeSequence(doc)
    .tracks.filter((track) => track.kind === kind)
    .sort((a, b) => a.index - b.index);
}

/** 同类型轨道中 index 最小的一条；没有则返回 null（调用方负责提示）。 */
export function defaultTrack(doc: ProjectDoc, kind: TrackKind): Track | null {
  return tracksOfKind(doc, kind)[0] ?? null;
}

export function findOverlap(track: Track, range: TimeRange, excludeClipId?: string): Clip | null {
  return (
    track.clips.find((clip) => {
      if (clip.id === excludeClipId) return false;
      return rangesOverlap(range, clipRange(clip));
    }) ?? null
  );
}

export interface PlacementCheck {
  ok: boolean;
  reason: string | null;
}

export function canPlaceClip(
  track: Track,
  clipId: string | null,
  startUs: Us,
  durationUs: Us,
): PlacementCheck {
  if (startUs < 0) return { ok: false, reason: '起点不能为负' };
  if (durationUs <= 0) return { ok: false, reason: '时长必须大于 0' };
  const overlap = findOverlap(track, { startUs, endUs: startUs + durationUs }, clipId ?? undefined);
  if (overlap) return { ok: false, reason: '与同轨片段重叠' };
  return { ok: true, reason: null };
}

/** 从期望位置开始向后寻找第一个可容纳的位置（用于“添加到时间轴”）。 */
export function nextFreeStart(track: Track, desiredStartUs: Us, durationUs: Us): Us {
  let start = Math.max(0, desiredStartUs);
  const sorted = sortClips(track.clips);
  for (const clip of sorted) {
    const range = clipRange(clip);
    if (start + durationUs <= range.startUs) break;
    if (start < range.endUs) start = range.endUs;
  }
  return start;
}

/** 片段内相对时间 → 源素材时间（V1 仅支持 speed = 1）。 */
export function clipSourceTimeUs(clip: Clip, timeUs: Us): Us {
  const offset = Math.max(0, timeUs - clip.timelineStartUs);
  return clip.sourceInUs + Math.round((offset * clip.speed.num) / clip.speed.den);
}

/** 吸附到最近的候选点（阈值内），否则返回原值。 */
export function snapUs(valueUs: Us, candidates: readonly Us[], thresholdUs: Us): Us {
  let best = valueUs;
  let bestDistance = thresholdUs;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - valueUs);
    if (distance <= bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.min(Math.max(volume, 0), 2);
}

export interface TrimResult {
  timelineStartUs: Us;
  durationUs: Us;
  sourceInUs: Us;
}

export interface TrimStartLimits {
  minDurationUs: Us;
  /** 左边缘允许的最早位置（通常为上一片段结束时刻）。 */
  minStartUs: Us;
}

/** 拖动片段左边缘：delta > 0 表示向右收窄。返回 null 表示该方向不可继续。 */
export function trimStart(clip: Clip, desiredDeltaUs: Us, limits: TrimStartLimits): TrimResult | null {
  const minDelta = Math.max(
    -clip.sourceInUs,
    limits.minStartUs - clip.timelineStartUs,
    limits.minDurationUs - clip.durationUs,
  );
  const maxDelta = clip.durationUs - limits.minDurationUs;
  const delta = Math.round(Math.min(Math.max(desiredDeltaUs, minDelta), maxDelta));
  if (delta === 0) return null;
  return {
    timelineStartUs: clip.timelineStartUs + delta,
    durationUs: clip.durationUs - delta,
    sourceInUs: clip.sourceInUs + delta,
  };
}

export interface TrimEndLimits {
  minDurationUs: Us;
  /** 允许的最大时长（源素材剩余长度与下一片段边界取小），null 表示只受源素材限制。 */
  maxDurationUs: Us | null;
}

/** 拖动片段右边缘：delta > 0 表示向右延长。 */
export function trimEnd(clip: Clip, desiredDeltaUs: Us, limits: TrimEndLimits): TrimResult | null {
  const minDelta = limits.minDurationUs - clip.durationUs;
  const maxDelta =
    limits.maxDurationUs === null ? Number.POSITIVE_INFINITY : limits.maxDurationUs - clip.durationUs;
  const delta = Math.round(Math.min(Math.max(desiredDeltaUs, minDelta), maxDelta));
  if (delta === 0) return null;
  return {
    timelineStartUs: clip.timelineStartUs,
    durationUs: clip.durationUs + delta,
    sourceInUs: clip.sourceInUs,
  };
}

/** 源素材可用总时长换算到时间线时长（考虑倍速）。 */
export function availableTimelineDurationUs(
  sourceDurationUs: Us | null,
  sourceInUs: Us,
  speed: { num: number; den: number },
): Us | null {
  if (sourceDurationUs === null) return null;
  const remaining = Math.max(0, sourceDurationUs - sourceInUs);
  return Math.round((remaining * speed.den) / speed.num);
}

export interface SplitValues {
  left: Clip;
  right: Clip;
}

/** 在时间线时刻 atTimeUs 处分割片段；边界不合法（过短）时返回 null。 */
export function splitClipValues(
  clip: Clip,
  atTimeUs: Us,
  ids: { leftId: string; rightId: string },
  minDurationUs: Us,
): SplitValues | null {
  const start = clip.timelineStartUs;
  const end = clipEndUs(clip);
  if (atTimeUs <= start + minDurationUs || atTimeUs >= end - minDurationUs) return null;

  const leftDuration = atTimeUs - start;
  const rightDuration = end - atTimeUs;
  const consumedSourceUs = Math.round((leftDuration * clip.speed.num) / clip.speed.den);

  return {
    left: { ...clip, id: ids.leftId, durationUs: leftDuration },
    right: {
      ...clip,
      id: ids.rightId,
      timelineStartUs: atTimeUs,
      durationUs: rightDuration,
      sourceInUs: clip.sourceInUs + consumedSourceUs,
    },
  };
}
