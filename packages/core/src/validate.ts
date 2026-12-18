/**
 * 工程文档校验：加载 / 保存前强制执行，错误必须带字段路径。
 * 规则见 docs/project-format.md 第 8 节。
 */

import { PROJECT_FILE_KIND, SCHEMA_VERSION, type ProjectDoc } from './project.js';
import { isValidRational } from './time.js';

export interface ValidationIssue {
  /** 字段路径，如 tracks[0].clips[1].durationUs */
  path: string;
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function validateProject(doc: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (path: string, message: string): void => {
    issues.push({ path, message });
  };

  if (!isRecord(doc)) {
    push('$', '工程文档必须是对象');
    return issues;
  }

  if (doc.kind !== PROJECT_FILE_KIND) {
    push('kind', `必须为 "${PROJECT_FILE_KIND}"，实际为 ${JSON.stringify(doc.kind)}`);
  }
  if (!isFiniteNumber(doc.schemaVersion) || doc.schemaVersion < 1) {
    push('schemaVersion', '必须为 >= 1 的整数');
  } else if (doc.schemaVersion > SCHEMA_VERSION) {
    push(
      'schemaVersion',
      `工程版本 ${doc.schemaVersion} 高于当前程序支持的 ${SCHEMA_VERSION}，请升级程序`,
    );
  }
  if (typeof doc.name !== 'string' || doc.name.trim() === '') {
    push('name', '项目名不能为空');
  }

  const canvas = doc.canvas;
  if (!isRecord(canvas)) {
    push('canvas', '缺少画布设置');
  } else {
    if (!isFiniteNumber(canvas.width) || canvas.width <= 0) push('canvas.width', '必须为正数');
    if (!isFiniteNumber(canvas.height) || canvas.height <= 0) push('canvas.height', '必须为正数');
    if (typeof canvas.backgroundColor !== 'string') push('canvas.backgroundColor', '必须为颜色字符串');
  }

  const frameRate = doc.frameRate;
  if (
    !isRecord(frameRate) ||
    !isValidRational({ num: Number(frameRate.num), den: Number(frameRate.den) })
  ) {
    push('frameRate', '必须为 { num > 0, den > 0 } 的有理数');
  }

  const audio = doc.audio;
  if (!isRecord(audio)) {
    push('audio', '缺少音频设置');
  } else {
    if (!isFiniteNumber(audio.sampleRate) || audio.sampleRate <= 0)
      push('audio.sampleRate', '必须为正数');
    if (audio.channels !== 1 && audio.channels !== 2) push('audio.channels', '仅支持 1 或 2 声道');
  }

  const assets = doc.assets;
  const assetIds = new Set<string>();
  if (!Array.isArray(assets)) {
    push('assets', '必须为数组');
  } else {
    assets.forEach((asset, index) => {
      const path = `assets[${index}]`;
      if (!isRecord(asset)) {
        push(path, '必须是对象');
        return;
      }
      if (typeof asset.id !== 'string' || asset.id === '') push(`${path}.id`, '缺少素材 ID');
      else if (assetIds.has(asset.id)) push(`${path}.id`, `素材 ID 重复：${asset.id}`);
      else assetIds.add(asset.id);
      if (!['video', 'audio', 'image'].includes(String(asset.kind))) {
        push(`${path}.kind`, '必须为 video/audio/image');
      }
      if (!isRecord(asset.source) || typeof asset.source.path !== 'string') {
        push(`${path}.source.path`, '缺少素材路径');
      }
      if (asset.durationUs !== null && (!isFiniteNumber(asset.durationUs) || asset.durationUs < 0)) {
        push(`${path}.durationUs`, '必须为非负整数或 null');
      }
    });
  }

  const tracks = doc.tracks;
  if (!Array.isArray(tracks)) {
    push('tracks', '必须为数组');
  } else {
    const indexes = new Set<number>();
    tracks.forEach((track, trackIndex) => {
      const path = `tracks[${trackIndex}]`;
      if (!isRecord(track)) {
        push(path, '必须是对象');
        return;
      }
      if (!isFiniteNumber(track.index)) push(`${path}.index`, '必须为数字');
      else if (indexes.has(track.index)) push(`${path}.index`, `轨道序号重复：${track.index}`);
      else indexes.add(track.index);

      const clips = track.clips;
      if (!Array.isArray(clips)) {
        push(`${path}.clips`, '必须为数组');
        return;
      }
      let previousEnd = -1;
      clips.forEach((clip, clipIndex) => {
        const clipPath = `${path}.clips[${clipIndex}]`;
        if (!isRecord(clip)) {
          push(clipPath, '必须是对象');
          return;
        }
        if (!isFiniteNumber(clip.timelineStartUs) || clip.timelineStartUs < 0) {
          push(`${clipPath}.timelineStartUs`, '必须为非负数');
        }
        if (!isFiniteNumber(clip.durationUs) || clip.durationUs <= 0) {
          push(`${clipPath}.durationUs`, '必须为正数');
        }
        if (clip.kind === 'media') {
          if (typeof clip.assetId !== 'string' || clip.assetId === '') {
            push(`${clipPath}.assetId`, 'media 片段必须引用素材');
          } else if (Array.isArray(assets) && !assetIds.has(clip.assetId)) {
            push(`${clipPath}.assetId`, `引用的素材不存在：${clip.assetId}`);
          }
        }
        const transform = clip.transform;
        if (!isRecord(transform)) {
          push(`${clipPath}.transform`, '缺少变换参数');
        } else {
          if (!isFiniteNumber(transform.opacity) || transform.opacity < 0 || transform.opacity > 1) {
            push(`${clipPath}.transform.opacity`, '必须在 0~1 之间');
          }
          if (!isFiniteNumber(transform.scale) || transform.scale <= 0) {
            push(`${clipPath}.transform.scale`, '必须为正数');
          }
        }
        if (!isFiniteNumber(clip.volume) || clip.volume < 0 || clip.volume > 2) {
          push(`${clipPath}.volume`, '必须在 0~2 之间');
        }
        if (isFiniteNumber(clip.timelineStartUs)) {
          if (clip.timelineStartUs < previousEnd) {
            push(`${clipPath}.timelineStartUs`, '与同轨前一片段重叠');
          }
          if (isFiniteNumber(clip.durationUs)) {
            previousEnd = clip.timelineStartUs + clip.durationUs;
          }
        }
      });
    });
  }

  if (!Array.isArray(doc.exportPresets) || doc.exportPresets.length === 0) {
    push('exportPresets', '至少需要一个导出预设');
  }

  return issues;
}

export function isProjectDoc(doc: unknown): doc is ProjectDoc {
  return validateProject(doc).length === 0;
}
