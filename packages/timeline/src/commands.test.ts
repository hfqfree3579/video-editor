import { activeSequence, createClip, createProject, findClip } from '@videostudio/core';
import { describe, expect, it } from 'vitest';
import {
  addClipCommand,
  addClipsCommand,
  addTransitionCommand,
  moveClipCommand,
  removeClipCommand,
  removeTransitionCommand,
  setTrackMutedCommand,
  splitClipCommand,
  trimClipCommand,
  updateClipCommand,
} from './commands.js';

const SEC = 1_000_000;

function docWithClip(startUs = 0, durationUs = SEC) {
  const doc = createProject();
  const track = activeSequence(doc).tracks[0]!;
  const clip = createClip({ timelineStartUs: startUs, durationUs });
  track.clips.push(clip);
  return { doc, track, clip };
}

describe('片段命令', () => {
  it('添加片段可完整回滚，重叠时拒绝创建', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    track.clips.push(createClip({ timelineStartUs: SEC, durationUs: SEC }));

    const clip = createClip({ timelineStartUs: 0, durationUs: SEC });
    const command = addClipCommand(track.id, clip);
    const applied = command.apply(doc);
    expect(activeSequence(applied).tracks[0]!.clips.map((item) => item.id)).toContain(clip.id);
    expect(command.revert(applied)).toEqual(doc);

    const overlapping = createClip({ timelineStartUs: SEC, durationUs: SEC });
    const invalid = addClipCommand(track.id, overlapping);
    expect(() => invalid.apply(doc)).toThrow(/重叠/);
  });

  it('移动片段保留其余字段并可回滚', () => {
    const { doc, clip } = docWithClip();
    const command = moveClipCommand(doc, clip.id, 3 * SEC);
    const applied = command.apply(doc);
    expect(findClip(applied, clip.id)?.clip.timelineStartUs).toBe(3 * SEC);
    expect(findClip(applied, clip.id)?.clip.durationUs).toBe(SEC);
    expect(command.revert(applied)).toEqual(doc);
  });

  it('移动片段拒绝负起点', () => {
    const { doc, clip } = docWithClip();
    expect(() => moveClipCommand(doc, clip.id, -1)).toThrow(/不能为负/);
  });

  it('裁剪片段同时修改起点、时长与源入点，且可回滚', () => {
    const { doc, clip } = docWithClip();
    const command = trimClipCommand(doc, clip.id, {
      timelineStartUs: 200_000,
      durationUs: 500_000,
      sourceInUs: 200_000,
    });
    const applied = command.apply(doc);
    expect(findClip(applied, clip.id)?.clip).toMatchObject({
      timelineStartUs: 200_000,
      durationUs: 500_000,
      sourceInUs: 200_000,
    });
    expect(command.revert(applied)).toEqual(doc);
  });

  it('分割片段生成两段且撤销后逐字节还原', () => {
    const { doc, clip } = docWithClip(0, 2 * SEC);
    const command = splitClipCommand(doc, clip.id, SEC);
    const applied = command.apply(doc);
    const clips = activeSequence(applied).tracks[0]!.clips;
    expect(clips).toHaveLength(2);
    expect(clips[0]!.durationUs + clips[1]!.durationUs).toBe(2 * SEC);
    expect(clips[1]!.timelineStartUs).toBe(SEC);
    expect(command.revert(applied)).toEqual(doc);
  });

  it('分割片段后重复 apply 结果稳定（ID 固定）', () => {
    const { doc, clip } = docWithClip(0, 2 * SEC);
    const command = splitClipCommand(doc, clip.id, SEC);
    expect(activeSequence(command.apply(doc)).tracks[0]!.clips.map((item) => item.id)).toEqual(
      activeSequence(command.apply(doc)).tracks[0]!.clips.map((item) => item.id),
    );
  });

  it('分割位置过近时拒绝创建', () => {
    const { doc, clip } = docWithClip(0, SEC);
    expect(() => splitClipCommand(doc, clip.id, 100)).toThrow(/分割位置无效/);
  });

  it('删除片段后可恢复到原位置', () => {
    const { doc, clip } = docWithClip();
    const command = removeClipCommand(doc, clip.id);
    const applied = command.apply(doc);
    expect(activeSequence(applied).tracks[0]!.clips).toHaveLength(0);
    expect(command.revert(applied)).toEqual(doc);
  });

  it('音量修改限制在 0~2 且可回滚', () => {
    const { doc, clip } = docWithClip();
    const command = updateClipCommand(doc, clip.id, { volume: 0.5 }, '调整音量');
    const applied = command.apply(doc);
    expect(findClip(applied, clip.id)?.clip.volume).toBe(0.5);
    expect(command.revert(applied)).toEqual(doc);
    expect(() => updateClipCommand(doc, clip.id, { volume: 3 })).toThrow(/音量/);
  });

  it('轨道静音可切换并回滚', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[1]!;
    const command = setTrackMutedCommand(doc, track.id, true);
    const applied = command.apply(doc);
    expect(activeSequence(applied).tracks.find((item) => item.id === track.id)?.muted).toBe(true);
    expect(command.revert(applied)).toEqual(doc);
  });
});

describe('转场与批量片段命令', () => {
  function adjacentDoc() {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    const first = createClip({ timelineStartUs: 0, durationUs: 2 * SEC });
    const second = createClip({ timelineStartUs: 2 * SEC, durationUs: 2 * SEC });
    track.clips.push(first, second);
    return { doc, track, first, second };
  }

  it('相邻片段添加淡入淡出，撤销后完全还原', () => {
    const { doc, first, second } = adjacentDoc();
    const command = addTransitionCommand(doc, first.id, second.id, {
      type: 'fade',
      durationUs: 400_000,
    });
    const applied = command.apply(doc);
    expect(activeSequence(applied).transitions).toHaveLength(1);
    expect(activeSequence(applied).transitions[0]).toMatchObject({
      fromClipId: first.id,
      toClipId: second.id,
      durationUs: 400_000,
      type: 'fade',
    });
    expect(command.revert(applied)).toEqual(doc);
  });

  it('转场拒绝非相邻、超长与重复', () => {
    const { doc, first, second } = adjacentDoc();
    const third = createClip({ timelineStartUs: 5 * SEC, durationUs: SEC });
    activeSequence(doc).tracks[0]!.clips.push(third);

    expect(() => addTransitionCommand(doc, first.id, third.id, { durationUs: 100_000 })).toThrow(
      /首尾相接/,
    );
    expect(() => addTransitionCommand(doc, first.id, second.id, { durationUs: 1_500_000 })).toThrow(
      /转场时长/,
    );

    const command = addTransitionCommand(doc, first.id, second.id, { durationUs: 300_000 });
    const applied = command.apply(doc);
    expect(() => addTransitionCommand(applied, first.id, second.id, { durationUs: 300_000 })).toThrow(
      /已有转场/,
    );
  });

  it('删除转场可回滚', () => {
    const { doc, first, second } = adjacentDoc();
    const added = addTransitionCommand(doc, first.id, second.id, { durationUs: 300_000 }).apply(doc);
    const transitionId = activeSequence(added).transitions[0]!.id;
    const command = removeTransitionCommand(added, transitionId);
    const removed = command.apply(added);
    expect(activeSequence(removed).transitions).toHaveLength(0);
    expect(command.revert(removed)).toEqual(added);
  });

  it('批量添加片段一次撤销，重叠批次整体拒绝', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    const clips = [
      createClip({ timelineStartUs: 0, durationUs: SEC }),
      createClip({ timelineStartUs: SEC, durationUs: SEC }),
    ];
    const command = addClipsCommand(track.id, clips);
    const applied = command.apply(doc);
    expect(activeSequence(applied).tracks[0]!.clips).toHaveLength(2);
    expect(command.revert(applied)).toEqual(doc);

    const overlapping = [
      createClip({ timelineStartUs: 0, durationUs: 2 * SEC }),
      createClip({ timelineStartUs: SEC, durationUs: SEC }),
    ];
    expect(() => addClipsCommand(track.id, overlapping).apply(doc)).toThrow(/重叠/);
  });
});
