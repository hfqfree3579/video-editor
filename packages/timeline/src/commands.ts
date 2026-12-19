/**
 * 时间轴编辑命令：片段增删、移动、裁剪、分割、属性与轨道状态。
 * 全部为纯函数，apply / revert 互为逆操作（见 docs/ARCHITECTURE.md ADR-06）。
 */

import {
  activeSequence,
  newId,
  updateActiveSequence,
  type Clip,
  type Command,
  type Crop,
  type ProjectDoc,
  type Transform,
  type Transition,
  type TransitionKind,
  type Us,
} from '@videostudio/core';
import { canPlaceClip, findTrack, sortClips, splitClipValues, type TrimResult } from './layout.js';

function replaceTrack(doc: ProjectDoc, trackId: string, clips: Clip[]): ProjectDoc {
  return updateActiveSequence(doc, (sequence) => ({
    ...sequence,
    tracks: sequence.tracks.map((track) => (track.id === trackId ? { ...track, clips } : track)),
  }));
}

/** 最小片段时长：1 毫秒，防止拖出零长度片段。 */
export const MIN_CLIP_DURATION_US = 1_000;

export function addClipCommand(trackId: string, clip: Clip): Command {
  return {
    type: 'clip.add',
    label: '添加片段',
    apply(doc) {
      const track = findTrack(doc, trackId);
      if (!track) throw new Error(`轨道不存在：${trackId}`);
      const check = canPlaceClip(track, clip.id, clip.timelineStartUs, clip.durationUs);
      if (!check.ok) throw new Error(`无法添加片段：${check.reason ?? '位置非法'}`);
      return replaceTrack(doc, trackId, sortClips([...track.clips, clip]));
    },
    revert(doc) {
      const track = findTrack(doc, trackId);
      if (!track) return doc;
      return replaceTrack(
        doc,
        trackId,
        track.clips.filter((item) => item.id !== clip.id),
      );
    },
  };
}

/** 批量添加片段（SRT 导入等）：一次撤销，且不会与已有片段重叠。 */
export function addClipsCommand(trackId: string, clips: readonly Clip[]): Command {
  const added = clips.slice().sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  return {
    type: 'clips.add',
    label: '添加多个片段',
    apply(doc) {
      const track = findTrack(doc, trackId);
      if (!track) throw new Error(`轨道不存在：${trackId}`);
      const accepted: Clip[] = [...track.clips];
      for (const clip of added) {
        const check = canPlaceClip(
          { ...track, clips: accepted },
          clip.id,
          clip.timelineStartUs,
          clip.durationUs,
        );
        if (!check.ok) throw new Error(`无法添加片段「${clip.label}」：${check.reason ?? '位置非法'}`);
        accepted.push(clip);
      }
      return replaceTrack(doc, trackId, sortClips(accepted));
    },
    revert(doc) {
      const track = findTrack(doc, trackId);
      if (!track) return doc;
      const ids = new Set(added.map((clip) => clip.id));
      return replaceTrack(
        doc,
        trackId,
        track.clips.filter((clip) => !ids.has(clip.id)),
      );
    },
  };
}

export function removeClipCommand(doc: ProjectDoc, clipId: string): Command {
  let snapshot: { trackId: string; clip: Clip } | null = null;
  for (const track of activeSequence(doc).tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) snapshot = { trackId: track.id, clip };
  }
  if (!snapshot) throw new Error(`片段不存在：${clipId}`);
  const { trackId, clip } = snapshot;

  return {
    type: 'clip.remove',
    label: '删除片段',
    apply(current) {
      const track = findTrack(current, trackId);
      if (!track) return current;
      return replaceTrack(
        current,
        trackId,
        track.clips.filter((item) => item.id !== clipId),
      );
    },
    revert(current) {
      const track = findTrack(current, trackId);
      if (!track) return current;
      return replaceTrack(current, trackId, sortClips([...track.clips, clip]));
    },
  };
}

export type ClipPatch = Partial<
  Pick<
    Clip,
    | 'timelineStartUs'
    | 'durationUs'
    | 'sourceInUs'
    | 'volume'
    | 'fit'
    | 'label'
    | 'transform'
    | 'crop'
    | 'effects'
    | 'masks'
    | 'keyframes'
    | 'speed'
    | 'text'
    | 'subtitle'
    | 'color'
  >
>;

function assertPatchValid(patch: ClipPatch): void {
  if (patch.timelineStartUs !== undefined && patch.timelineStartUs < 0) {
    throw new Error('片段起点不能为负');
  }
  if (patch.durationUs !== undefined && patch.durationUs < MIN_CLIP_DURATION_US) {
    throw new Error('片段时长不能小于 1 毫秒');
  }
  if (patch.sourceInUs !== undefined && patch.sourceInUs < 0) {
    throw new Error('源入点不能为负');
  }
  if (patch.volume !== undefined && (patch.volume < 0 || patch.volume > 2)) {
    throw new Error('音量必须在 0~2 之间');
  }
  if (patch.speed !== undefined && (patch.speed.num <= 0 || patch.speed.den <= 0)) {
    throw new Error('倍速必须为正有理数');
  }
  if (patch.transform !== undefined) {
    const { opacity, scale } = patch.transform;
    if (opacity < 0 || opacity > 1) throw new Error('不透明度必须在 0~1 之间');
    if (scale <= 0) throw new Error('缩放必须为正数');
  }
  if (patch.crop !== undefined && patch.crop !== null) {
    const { left, right, top, bottom } = patch.crop;
    for (const value of [left, right, top, bottom]) {
      if (value < 0 || value > 1) throw new Error('裁切比例必须在 0~1 之间');
    }
    if (left + right + top + bottom >= 1) throw new Error('四边裁切比例之和必须小于 1');
  }
}

/** 通用片段更新：只记录被修改字段的旧值，撤销时精确还原。 */
export function updateClipCommand(
  doc: ProjectDoc,
  clipId: string,
  patch: ClipPatch,
  label = '调整片段',
): Command {
  assertPatchValid(patch);
  const previous: ClipPatch = {};
  let trackId: string | null = null;
  let before: Clip | null = null;

  for (const track of activeSequence(doc).tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (!clip) continue;
    trackId = track.id;
    before = clip;
    for (const key of Object.keys(patch) as Array<keyof ClipPatch>) {
      (previous as Record<string, unknown>)[key] = clip[key];
    }
  }
  if (!trackId || !before) throw new Error(`片段不存在：${clipId}`);
  const targetTrackId = trackId;

  const applyPatch = (doc2: ProjectDoc, values: ClipPatch): ProjectDoc => {
    const track = findTrack(doc2, targetTrackId);
    if (!track) return doc2;
    const clips = track.clips.map((clip) => (clip.id === clipId ? { ...clip, ...values } : clip));
    return replaceTrack(doc2, targetTrackId, sortClips(clips));
  };

  return {
    type: 'clip.update',
    label,
    apply(current) {
      return applyPatch(current, patch);
    },
    revert(current) {
      return applyPatch(current, previous);
    },
  };
}

export function moveClipCommand(doc: ProjectDoc, clipId: string, startUs: Us): Command {
  return updateClipCommand(doc, clipId, { timelineStartUs: startUs }, '移动片段');
}

export function trimClipCommand(doc: ProjectDoc, clipId: string, values: TrimResult): Command {
  return updateClipCommand(
    doc,
    clipId,
    {
      timelineStartUs: values.timelineStartUs,
      durationUs: values.durationUs,
      sourceInUs: values.sourceInUs,
    },
    '裁剪片段',
  );
}

/** 变换参数更新（位置/缩放/旋转/透明度），供检查器与画布拖拽使用。 */
export function updateClipTransformCommand(
  doc: ProjectDoc,
  clipId: string,
  patch: Partial<Transform>,
  label = '调整画面变换',
): Command {
  const found = findClipInActive(doc, clipId);
  if (!found) throw new Error(`片段不存在：${clipId}`);
  return updateClipCommand(doc, clipId, { transform: { ...found.transform, ...patch } }, label);
}

export function updateClipCropCommand(
  doc: ProjectDoc,
  clipId: string,
  crop: Crop | null,
  label = '调整裁切',
): Command {
  return updateClipCommand(doc, clipId, { crop }, label);
}

export interface SplitClipOptions {
  minDurationUs?: Us;
  rightClipId?: string;
}

export function splitClipCommand(
  doc: ProjectDoc,
  clipId: string,
  atTimeUs: Us,
  options: SplitClipOptions = {},
): Command {
  const minDurationUs = options.minDurationUs ?? MIN_CLIP_DURATION_US;
  let trackId: string | null = null;
  let original: Clip | null = null;
  let index = -1;

  for (const track of activeSequence(doc).tracks) {
    const found = track.clips.findIndex((item) => item.id === clipId);
    if (found >= 0) {
      trackId = track.id;
      original = track.clips[found] ?? null;
      index = found;
    }
  }
  if (!trackId || !original) throw new Error(`片段不存在：${clipId}`);

  const values = splitClipValues(
    original,
    atTimeUs,
    { leftId: newId('clp'), rightId: options.rightClipId ?? newId('clp') },
    minDurationUs,
  );
  if (!values) throw new Error('分割位置无效：距离片段边界过近');

  const targetTrackId = trackId;
  const sourceClip = original;

  return {
    type: 'clip.split',
    label: '分割片段',
    apply(current) {
      const track = findTrack(current, targetTrackId);
      if (!track) return current;
      const clips = track.clips.flatMap((clip) =>
        clip.id === clipId ? [values.left, values.right] : [clip],
      );
      return replaceTrack(current, targetTrackId, sortClips(clips));
    },
    revert(current) {
      const track = findTrack(current, targetTrackId);
      if (!track) return current;
      const clips = track.clips.filter(
        (clip) => clip.id !== values.left.id && clip.id !== values.right.id,
      );
      const restored = [...clips];
      restored.splice(Math.min(index, restored.length), 0, sourceClip);
      return replaceTrack(current, targetTrackId, sortClips(restored));
    },
  };
}

export function setTrackMutedCommand(doc: ProjectDoc, trackId: string, muted: boolean): Command {
  const target = findTrack(doc, trackId);
  if (!target) throw new Error(`轨道不存在：${trackId}`);
  const previous = target.muted;
  return {
    type: 'track.mute',
    label: muted ? '静音轨道' : '取消静音',
    apply(current) {
      return updateActiveSequence(current, (sequence) => ({
        ...sequence,
        tracks: sequence.tracks.map((track) => (track.id === trackId ? { ...track, muted } : track)),
      }));
    },
    revert(current) {
      return updateActiveSequence(current, (sequence) => ({
        ...sequence,
        tracks: sequence.tracks.map((track) =>
          track.id === trackId ? { ...track, muted: previous } : track,
        ),
      }));
    },
  };
}

function findClipInActive(doc: ProjectDoc, clipId: string): Clip | null {
  for (const track of activeSequence(doc).tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) return clip;
  }
  return null;
}

export interface TransitionOptions {
  type?: TransitionKind;
  durationUs: Us;
}

/**
 * 在相邻片段之间添加转场。
 * 约束：同轨、首尾相接、时长不超过任一相邻片段的一半；重复转场直接拒绝。
 */
export function addTransitionCommand(
  doc: ProjectDoc,
  fromClipId: string,
  toClipId: string,
  options: TransitionOptions,
): Command {
  const sequence = activeSequence(doc);
  let trackId: string | null = null;
  let from: Clip | null = null;
  let to: Clip | null = null;
  for (const track of sequence.tracks) {
    const fromClip = track.clips.find((clip) => clip.id === fromClipId);
    const toClip = track.clips.find((clip) => clip.id === toClipId);
    if (fromClip && toClip) {
      trackId = track.id;
      from = fromClip;
      to = toClip;
    }
  }
  if (!trackId || !from || !to) throw new Error('转场需要同一轨道上的两个片段');
  if (from.timelineStartUs + from.durationUs !== to.timelineStartUs) {
    throw new Error('转场只支持首尾相接的相邻片段');
  }
  const durationUs = Math.round(options.durationUs);
  const maxDuration = Math.min(from.durationUs, to.durationUs) / 2;
  if (durationUs <= 0 || durationUs > maxDuration) {
    throw new Error(`转场时长必须在 1 微秒到 ${(maxDuration / 1_000_000).toFixed(2)} 秒之间`);
  }
  const duplicated = sequence.transitions.some(
    (transition) => transition.fromClipId === fromClipId && transition.toClipId === toClipId,
  );
  if (duplicated) throw new Error('这两个片段之间已有转场');

  const transition: Transition = {
    id: newId('trs'),
    type: options.type ?? 'fade',
    durationUs,
    params: {},
    fromClipId,
    toClipId,
    alignment: 'center',
  };

  return {
    type: 'transition.add',
    label: '添加转场',
    apply(current) {
      return updateActiveSequence(current, (item) => ({
        ...item,
        transitions: [...item.transitions, transition],
      }));
    },
    revert(current) {
      return updateActiveSequence(current, (item) => ({
        ...item,
        transitions: item.transitions.filter((entry) => entry.id !== transition.id),
      }));
    },
  };
}

export function removeTransitionCommand(doc: ProjectDoc, transitionId: string): Command {
  const sequence = activeSequence(doc);
  const target = sequence.transitions.find((transition) => transition.id === transitionId);
  if (!target) throw new Error(`转场不存在：${transitionId}`);
  const snapshot: Transition = { ...target };
  return {
    type: 'transition.remove',
    label: '删除转场',
    apply(current) {
      return updateActiveSequence(current, (item) => ({
        ...item,
        transitions: item.transitions.filter((transition) => transition.id !== transitionId),
      }));
    },
    revert(current) {
      return updateActiveSequence(current, (item) => ({
        ...item,
        transitions: [...item.transitions, snapshot],
      }));
    },
  };
}
