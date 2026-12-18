/**
 * 命令系统：所有编辑动作的唯一入口。
 * 约束（见 docs/architecture.md ADR-005）：
 * - 命令必须是纯函数，只依赖传入文档；
 * - apply / revert 互为逆操作；
 * - 命令不得读写 store、不得访问 DOM。
 */

import { createTrack, type ProjectDoc, type Track, type TrackKind } from './project.js';

export interface Command {
  readonly type: string;
  readonly label: string;
  apply(doc: ProjectDoc): ProjectDoc;
  revert(doc: ProjectDoc): ProjectDoc;
}

function nextTrackIndex(doc: ProjectDoc): number {
  return doc.tracks.reduce((max, track) => Math.max(max, track.index), -1) + 1;
}

/** 新增轨道。轨道 ID 在命令创建时固定，保证 redo 结果稳定。 */
export function addTrackCommand(kind: TrackKind, name?: string): Command {
  const track = createTrack(kind, 0, name);
  return {
    type: 'track.add',
    label: kind === 'video' ? '添加视频轨' : '添加音频轨',
    apply(doc) {
      const inserted: Track = { ...track, index: nextTrackIndex(doc) };
      return { ...doc, tracks: [...doc.tracks, inserted] };
    },
    revert(doc) {
      return { ...doc, tracks: doc.tracks.filter((item) => item.id !== track.id) };
    },
  };
}

/** 删除轨道（同时移除其片段）。 */
export function removeTrackCommand(doc: ProjectDoc, trackId: string): Command {
  const target = doc.tracks.find((track) => track.id === trackId);
  if (!target) throw new Error(`轨道不存在：${trackId}`);
  const snapshot: Track = { ...target, clips: [...target.clips] };
  return {
    type: 'track.remove',
    label: '删除轨道',
    apply(current) {
      return { ...current, tracks: current.tracks.filter((track) => track.id !== snapshot.id) };
    },
    revert(current) {
      return { ...current, tracks: [...current.tracks, snapshot] };
    },
  };
}

/** 重命名项目。需要显式传入旧名称，保证 revert 不依赖外部状态。 */
export function renameProjectCommand(previousName: string, nextName: string): Command {
  const trimmed = nextName.trim();
  if (trimmed === '') throw new Error('项目名不能为空');
  return {
    type: 'project.rename',
    label: '重命名项目',
    apply(doc) {
      return { ...doc, name: trimmed };
    },
    revert(doc) {
      return { ...doc, name: previousName };
    },
  };
}
