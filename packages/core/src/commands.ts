/**
 * 命令系统：所有编辑动作的唯一入口。
 * 约束（见 docs/ARCHITECTURE.md ADR-06）：
 * - 命令必须是纯函数，只依赖传入文档；
 * - apply / revert 互为逆操作；
 * - 命令不得读写 store、不得访问 DOM。
 */

import {
  activeSequence,
  createTrack,
  updateActiveSequence,
  type Clip,
  type MediaAsset,
  type ProjectDoc,
  type Track,
  type TrackKind,
} from './project.js';

export interface Command {
  readonly type: string;
  readonly label: string;
  apply(doc: ProjectDoc): ProjectDoc;
  revert(doc: ProjectDoc): ProjectDoc;
}

function nextTrackIndex(doc: ProjectDoc): number {
  return activeSequence(doc).tracks.reduce((max, track) => Math.max(max, track.index), -1) + 1;
}

/** 新增轨道。轨道 ID 在命令创建时固定，保证 redo 结果稳定。 */
export function addTrackCommand(kind: TrackKind, name?: string): Command {
  const track = createTrack(kind, 0, name);
  return {
    type: 'track.add',
    label: `添加${track.name.replace(/\s\d+$/, '')}轨`,
    apply(doc) {
      const inserted: Track = { ...track, index: nextTrackIndex(doc) };
      return updateActiveSequence(doc, (sequence) => ({
        ...sequence,
        tracks: [...sequence.tracks, inserted],
      }));
    },
    revert(doc) {
      return updateActiveSequence(doc, (sequence) => ({
        ...sequence,
        tracks: sequence.tracks.filter((item) => item.id !== track.id),
      }));
    },
  };
}

/** 删除轨道（同时移除其片段）。 */
export function removeTrackCommand(doc: ProjectDoc, trackId: string): Command {
  const target = activeSequence(doc).tracks.find((track) => track.id === trackId);
  if (!target) throw new Error(`轨道不存在：${trackId}`);
  const snapshot: Track = { ...target, clips: [...target.clips] };
  return {
    type: 'track.remove',
    label: '删除轨道',
    apply(current) {
      return updateActiveSequence(current, (sequence) => ({
        ...sequence,
        tracks: sequence.tracks.filter((track) => track.id !== snapshot.id),
      }));
    },
    revert(current) {
      return updateActiveSequence(current, (sequence) => ({
        ...sequence,
        tracks: [...sequence.tracks, snapshot],
      }));
    },
  };
}

export type TrackStatePatch = Partial<
  Pick<Track, 'name' | 'muted' | 'solo' | 'locked' | 'hidden' | 'gain'>
>;

/** 修改轨道状态（静音/独奏/锁定/隐藏/增益/名称），只记录被改字段的旧值。 */
export function setTrackStateCommand(doc: ProjectDoc, trackId: string, patch: TrackStatePatch): Command {
  const target = activeSequence(doc).tracks.find((track) => track.id === trackId);
  if (!target) throw new Error(`轨道不存在：${trackId}`);
  if (patch.gain !== undefined && (patch.gain < 0 || patch.gain > 4)) {
    throw new RangeError('轨道增益必须在 0~4 之间');
  }
  if (patch.name !== undefined && patch.name.trim() === '') {
    throw new Error('轨道名不能为空');
  }
  const previous: TrackStatePatch = {};
  for (const key of Object.keys(patch) as Array<keyof TrackStatePatch>) {
    (previous as Record<string, unknown>)[key] = target[key];
  }

  const applyPatch = (current: ProjectDoc, values: TrackStatePatch): ProjectDoc =>
    updateActiveSequence(current, (sequence) => ({
      ...sequence,
      tracks: sequence.tracks.map((track) => (track.id === trackId ? { ...track, ...values } : track)),
    }));

  return {
    type: 'track.update',
    label: '修改轨道状态',
    apply(current) {
      return applyPatch(current, patch);
    },
    revert(current) {
      return applyPatch(current, previous);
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

/** 导入素材：素材 ID 在命令创建时固定，redo 结果稳定。 */
export function addAssetCommand(asset: MediaAsset): Command {
  return {
    type: 'asset.add',
    label: '导入素材',
    apply(doc) {
      return { ...doc, assets: [...doc.assets, asset] };
    },
    revert(doc) {
      return { ...doc, assets: doc.assets.filter((item) => item.id !== asset.id) };
    },
  };
}

interface RemovedClipSnapshot {
  sequenceIndex: number;
  trackId: string;
  index: number;
  clip: Clip;
}

export type AssetRelocation = Pick<MediaAsset, 'name' | 'source' | 'durationUs' | 'probe'>;

/** 重新定位缺失素材：保留素材 ID 与片段引用，只更新来源与探测信息。 */
export function relocateAssetCommand(
  doc: ProjectDoc,
  assetId: string,
  relocation: AssetRelocation,
): Command {
  const target = doc.assets.find((item) => item.id === assetId);
  if (!target) throw new Error(`素材不存在：${assetId}`);
  const previous: AssetRelocation & { missing: boolean } = {
    name: target.name,
    source: target.source,
    durationUs: target.durationUs,
    probe: target.probe,
    missing: target.missing,
  };

  const applyValues = (
    current: ProjectDoc,
    values: AssetRelocation & { missing: boolean },
  ): ProjectDoc => ({
    ...current,
    assets: current.assets.map((asset) => (asset.id === assetId ? { ...asset, ...values } : asset)),
  });

  return {
    type: 'asset.relocate',
    label: '重新定位素材',
    apply(current) {
      return applyValues(current, { ...relocation, missing: false });
    },
    revert(current) {
      return applyValues(current, previous);
    },
  };
}

/**
 * 移除素材：同时移除引用它的片段（否则文档校验会因悬空引用失败）。
 * 撤销时按原序列 / 原索引位置逐个插回，保证文档逐字节恢复。
 */
export function removeAssetCommand(doc: ProjectDoc, assetId: string): Command {
  const asset = doc.assets.find((item) => item.id === assetId);
  if (!asset) throw new Error(`素材不存在：${assetId}`);

  const removed: RemovedClipSnapshot[] = [];
  doc.sequences.forEach((sequence, sequenceIndex) => {
    for (const track of sequence.tracks) {
      track.clips.forEach((clip, index) => {
        if (clip.assetId === assetId) removed.push({ sequenceIndex, trackId: track.id, index, clip });
      });
    }
  });

  return {
    type: 'asset.remove',
    label: '移除素材',
    apply(current) {
      return {
        ...current,
        assets: current.assets.filter((item) => item.id !== assetId),
        sequences: current.sequences.map((sequence) => ({
          ...sequence,
          tracks: sequence.tracks.map((track) => ({
            ...track,
            clips: track.clips.filter((clip) => clip.assetId !== assetId),
          })),
        })),
      };
    },
    revert(current) {
      const sequences = current.sequences.map((sequence, sequenceIndex) => ({
        ...sequence,
        tracks: sequence.tracks.map((track) => {
          const snapshots = removed
            .filter(
              (snapshot) => snapshot.sequenceIndex === sequenceIndex && snapshot.trackId === track.id,
            )
            .sort((a, b) => a.index - b.index);
          if (snapshots.length === 0) return track;
          const clips = [...track.clips];
          for (const snapshot of snapshots) {
            clips.splice(Math.min(snapshot.index, clips.length), 0, snapshot.clip);
          }
          return { ...track, clips };
        }),
      }));
      return { ...current, assets: [...current.assets, asset], sequences };
    },
  };
}
