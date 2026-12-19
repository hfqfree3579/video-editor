import { activeSequence, createClip, createProject } from '@videostudio/core';
import { describe, expect, it } from 'vitest';
import {
  canPlaceClip,
  clipSourceTimeUs,
  findOverlap,
  nextFreeStart,
  rangesOverlap,
  snapUs,
  splitClipValues,
  trimEnd,
  trimStart,
} from './layout.js';

const SEC = 1_000_000;

describe('时间轴布局', () => {
  it('区间重叠按半开区间判断，首尾相接不算重叠', () => {
    expect(rangesOverlap({ startUs: 0, endUs: SEC }, { startUs: SEC, endUs: 2 * SEC })).toBe(false);
    expect(rangesOverlap({ startUs: 0, endUs: SEC }, { startUs: SEC - 1, endUs: 2 * SEC })).toBe(true);
  });

  it('同轨重叠检测能排除自身', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    const clip = createClip({ timelineStartUs: 0, durationUs: SEC });
    track.clips.push(clip);
    expect(findOverlap(track, { startUs: 0, endUs: SEC }, clip.id)).toBeNull();
    expect(findOverlap(track, { startUs: 0, endUs: SEC })).toBe(clip);
  });

  it('向后顺延找到第一个可放置位置', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    track.clips.push(createClip({ timelineStartUs: 0, durationUs: SEC }));
    track.clips.push(createClip({ timelineStartUs: 2 * SEC, durationUs: SEC }));
    expect(nextFreeStart(track, 0, SEC / 2)).toBe(SEC);
    expect(nextFreeStart(track, 1_500_000, SEC)).toBe(3 * SEC);
    expect(nextFreeStart(track, 5 * SEC, SEC)).toBe(5 * SEC);
  });

  it('放置校验拒绝负起点、零时长与重叠', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    track.clips.push(createClip({ timelineStartUs: SEC, durationUs: SEC }));
    expect(canPlaceClip(track, null, -1, SEC).ok).toBe(false);
    expect(canPlaceClip(track, null, 0, 0).ok).toBe(false);
    expect(canPlaceClip(track, null, SEC / 2, SEC).ok).toBe(false);
    expect(canPlaceClip(track, null, 0, SEC).ok).toBe(true);
  });

  it('吸附只在阈值内生效', () => {
    const candidates = [1_000_000, 3_000_000];
    expect(snapUs(1_020_000, candidates, 50_000)).toBe(1_000_000);
    expect(snapUs(1_200_000, candidates, 50_000)).toBe(1_200_000);
  });

  it('片段源时间按入点与偏移换算', () => {
    const clip = createClip({ timelineStartUs: SEC, durationUs: 2 * SEC, sourceInUs: 500_000 });
    expect(clipSourceTimeUs(clip, SEC)).toBe(500_000);
    expect(clipSourceTimeUs(clip, SEC + 500_000)).toBe(1_000_000);
  });
});

describe('裁剪取值', () => {
  it('左边缘受源入点、片段起点与最小时长共同约束', () => {
    const clip = createClip({ timelineStartUs: SEC, durationUs: 2 * SEC, sourceInUs: 300_000 });

    // 向右收窄 200ms
    expect(trimStart(clip, 200_000, { minDurationUs: 100_000, minStartUs: 0 })).toEqual({
      timelineStartUs: SEC + 200_000,
      durationUs: 2 * SEC - 200_000,
      sourceInUs: 500_000,
    });

    // 向左扩展最多到源入点 0
    expect(trimStart(clip, -SEC, { minDurationUs: 100_000, minStartUs: 0 })).toEqual({
      timelineStartUs: SEC - 300_000,
      durationUs: 2 * SEC + 300_000,
      sourceInUs: 0,
    });

    // 不允许越过上一片段结束位置
    expect(trimStart(clip, -SEC, { minDurationUs: 100_000, minStartUs: 800_000 })?.timelineStartUs).toBe(
      800_000,
    );

    // 收窄不能低于最小时长
    expect(trimStart(clip, 5 * SEC, { minDurationUs: 100_000, minStartUs: 0 })).toEqual({
      timelineStartUs: SEC + (2 * SEC - 100_000),
      durationUs: 100_000,
      sourceInUs: 300_000 + (2 * SEC - 100_000),
    });

    // 无变化返回 null
    expect(trimStart(clip, 0, { minDurationUs: 100_000, minStartUs: 0 })).toBeNull();
  });

  it('右边缘受最小时长与可用源时长约束', () => {
    const clip = createClip({ timelineStartUs: 0, durationUs: SEC, sourceInUs: 0 });

    expect(trimEnd(clip, 500_000, { minDurationUs: 100_000, maxDurationUs: 2 * SEC })).toEqual({
      timelineStartUs: 0,
      durationUs: 1_500_000,
      sourceInUs: 0,
    });

    expect(trimEnd(clip, 5 * SEC, { minDurationUs: 100_000, maxDurationUs: 2 * SEC })?.durationUs).toBe(
      2 * SEC,
    );

    expect(trimEnd(clip, -5 * SEC, { minDurationUs: 100_000, maxDurationUs: null })?.durationUs).toBe(
      100_000,
    );

    expect(trimEnd(clip, 0, { minDurationUs: 100_000, maxDurationUs: null })).toBeNull();
  });
});

describe('分割取值', () => {
  it('分割后两段首尾相接，右段入点顺延', () => {
    const clip = createClip({ timelineStartUs: SEC, durationUs: 2 * SEC, sourceInUs: 200_000 });
    const values = splitClipValues(clip, 2 * SEC, { leftId: 'clp_left', rightId: 'clp_right' }, 1_000);
    expect(values).not.toBeNull();
    expect(values!.left).toMatchObject({
      id: 'clp_left',
      timelineStartUs: SEC,
      durationUs: SEC,
      sourceInUs: 200_000,
    });
    expect(values!.right).toMatchObject({
      id: 'clp_right',
      timelineStartUs: 2 * SEC,
      durationUs: SEC,
      sourceInUs: 200_000 + SEC,
    });
  });

  it('距离边界过近时拒绝分割', () => {
    const clip = createClip({ timelineStartUs: 0, durationUs: SEC });
    expect(splitClipValues(clip, 500, { leftId: 'l', rightId: 'r' }, 1_000)).toBeNull();
    expect(splitClipValues(clip, SEC - 500, { leftId: 'l', rightId: 'r' }, 1_000)).toBeNull();
  });
});
