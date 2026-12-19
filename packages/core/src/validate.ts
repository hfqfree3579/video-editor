/**
 * 工程文档校验：加载 / 保存前强制执行，错误必须带字段路径。
 * 规则见 docs/PROJECT_MODEL.md §5.3。
 */

import {
  MASK_KINDS,
  PROJECT_FILE_KIND,
  SCHEMA_VERSION,
  SUPPORTED_EFFECT_TYPES,
  type ProjectDoc,
} from './project.js';
import { isValidRational } from './time.js';

export interface ValidationIssue {
  /** 字段路径，如 sequences[0].tracks[0].clips[1].durationUs */
  path: string;
  message: string;
}

const TRACK_KINDS = ['video', 'audio', 'text', 'subtitle', 'adjustment'];
const CLIP_KINDS = ['media', 'text', 'subtitle', 'solid', 'adjustment'];
const PREVIEW_QUALITIES = ['full', 'half', 'quarter'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateCrop(crop: unknown, path: string, push: (path: string, message: string) => void): void {
  if (crop === null || crop === undefined) return;
  if (!isRecord(crop)) {
    push(path, '必须为对象或 null');
    return;
  }
  let sum = 0;
  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    const value = crop[side];
    if (!isFiniteNumber(value) || value < 0 || value > 1) {
      push(`${path}.${side}`, '必须在 0~1 之间');
      return;
    }
    sum += value;
  }
  if (sum >= 1) push(path, '四边裁切比例之和必须小于 1');
}

function validateMasks(
  masks: unknown,
  path: string,
  push: (path: string, message: string) => void,
): void {
  if (!Array.isArray(masks)) {
    push(path, '必须为数组');
    return;
  }
  masks.forEach((mask, index) => {
    const maskPath = `${path}[${index}]`;
    if (!isRecord(mask)) {
      push(maskPath, '必须是对象');
      return;
    }
    if (typeof mask.id !== 'string' || mask.id === '') push(`${maskPath}.id`, '缺少蒙版 ID');
    if (!MASK_KINDS.includes(mask.type as (typeof MASK_KINDS)[number])) {
      push(`${maskPath}.type`, `不支持的蒙版类型：${JSON.stringify(mask.type)}`);
    }
    if (!Array.isArray(mask.points)) {
      push(`${maskPath}.points`, '必须为数组');
    } else {
      mask.points.forEach((point, pointIndex) => {
        if (
          !isRecord(point) ||
          !isFiniteNumber(point.x) ||
          !isFiniteNumber(point.y) ||
          point.x < 0 ||
          point.x > 1 ||
          point.y < 0 ||
          point.y > 1
        ) {
          push(`${maskPath}.points[${pointIndex}]`, '必须为 0~1 的归一化坐标');
        }
      });
    }
    if (!isFiniteNumber(mask.opacity) || mask.opacity < 0 || mask.opacity > 1) {
      push(`${maskPath}.opacity`, '必须在 0~1 之间');
    }
    if (!isFiniteNumber(mask.feather) || mask.feather < 0) {
      push(`${maskPath}.feather`, '必须为非负数');
    }
    if (mask.aiMaskRef !== null && mask.aiMaskRef !== undefined) {
      if (
        !isRecord(mask.aiMaskRef) ||
        typeof mask.aiMaskRef.assetId !== 'string' ||
        !['alpha-video', 'mask-video'].includes(String(mask.aiMaskRef.mode))
      ) {
        push(`${maskPath}.aiMaskRef`, '必须为 { assetId, mode: alpha-video|mask-video } 或 null');
      }
    }
  });
}

function validateClip(
  clip: unknown,
  clipPath: string,
  assetIds: Set<string>,
  push: (path: string, message: string) => void,
): { startUs: number; endUs: number } | null {
  if (!isRecord(clip)) {
    push(clipPath, '必须是对象');
    return null;
  }
  if (typeof clip.id !== 'string' || clip.id === '') push(`${clipPath}.id`, '缺少片段 ID');
  if (!CLIP_KINDS.includes(String(clip.kind))) {
    push(`${clipPath}.kind`, '必须为 media/text/subtitle/solid/adjustment');
  }
  if (!isFiniteNumber(clip.timelineStartUs) || clip.timelineStartUs < 0) {
    push(`${clipPath}.timelineStartUs`, '必须为非负数');
  }
  if (!isFiniteNumber(clip.durationUs) || clip.durationUs <= 0) {
    push(`${clipPath}.durationUs`, '必须为正数');
  }
  if (!isFiniteNumber(clip.sourceInUs) || clip.sourceInUs < 0) {
    push(`${clipPath}.sourceInUs`, '必须为非负数');
  }
  if (clip.kind === 'media') {
    if (typeof clip.assetId !== 'string' || clip.assetId === '') {
      push(`${clipPath}.assetId`, 'media 片段必须引用素材');
    } else if (!assetIds.has(clip.assetId)) {
      push(`${clipPath}.assetId`, `引用的素材不存在：${clip.assetId}`);
    }
  }
  if (!isRecord(clip.speed) || !isValidRational(clip.speed as never)) {
    push(`${clipPath}.speed`, '必须为 { num > 0, den > 0 } 的有理数');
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
  if (clip.layerOrder !== undefined && !isFiniteNumber(clip.layerOrder)) {
    push(`${clipPath}.layerOrder`, '必须为数字');
  }
  validateCrop(clip.crop, `${clipPath}.crop`, push);
  validateMasks(clip.masks, `${clipPath}.masks`, push);
  if (!Array.isArray(clip.effects)) {
    push(`${clipPath}.effects`, '必须为数组');
  } else {
    clip.effects.forEach((effect, index) => {
      if (!isRecord(effect)) {
        push(`${clipPath}.effects[${index}]`, '必须是对象');
        return;
      }
      if (!SUPPORTED_EFFECT_TYPES.includes(effect.effectType as never)) {
        push(
          `${clipPath}.effects[${index}].effectType`,
          `不支持的效果类型：${JSON.stringify(effect.effectType)}`,
        );
      }
    });
  }
  if (!Array.isArray(clip.keyframes)) push(`${clipPath}.keyframes`, '必须为数组');
  if (!Array.isArray(clip.speedCurve)) push(`${clipPath}.speedCurve`, '必须为数组');
  if (!Array.isArray(clip.audioAutomation)) push(`${clipPath}.audioAutomation`, '必须为数组');
  if (clip.subtitle !== null && clip.subtitle !== undefined) {
    if (!isRecord(clip.subtitle) || typeof clip.subtitle.text !== 'string') {
      push(`${clipPath}.subtitle`, '必须为 { text, language, source } 或 null');
    }
  }

  if (isFiniteNumber(clip.timelineStartUs) && isFiniteNumber(clip.durationUs)) {
    return { startUs: clip.timelineStartUs, endUs: clip.timelineStartUs + clip.durationUs };
  }
  return null;
}

function validateSequence(
  sequence: unknown,
  seqPath: string,
  assetIds: Set<string>,
  push: (path: string, message: string) => void,
): void {
  if (!isRecord(sequence)) {
    push(seqPath, '必须是对象');
    return;
  }
  if (typeof sequence.id !== 'string' || sequence.id === '') push(`${seqPath}.id`, '缺少序列 ID');
  if (typeof sequence.name !== 'string' || sequence.name.trim() === '') {
    push(`${seqPath}.name`, '序列名不能为空');
  }
  if (!isFiniteNumber(sequence.width) || sequence.width <= 0) {
    push(`${seqPath}.width`, '必须为正数');
  }
  if (!isFiniteNumber(sequence.height) || sequence.height <= 0) {
    push(`${seqPath}.height`, '必须为正数');
  }
  if (
    !isRecord(sequence.frameRate) ||
    !isValidRational({
      num: Number(sequence.frameRate.num),
      den: Number(sequence.frameRate.den),
    })
  ) {
    push(`${seqPath}.frameRate`, '必须为 { num > 0, den > 0 } 的有理数');
  }
  const audio = sequence.audio;
  if (!isRecord(audio)) {
    push(`${seqPath}.audio`, '缺少音频设置');
  } else {
    if (!isFiniteNumber(audio.sampleRate) || audio.sampleRate <= 0) {
      push(`${seqPath}.audio.sampleRate`, '必须为正数');
    }
    if (audio.channels !== 1 && audio.channels !== 2) {
      push(`${seqPath}.audio.channels`, '仅支持 1 或 2 声道');
    }
  }
  if (typeof sequence.backgroundColor !== 'string') {
    push(`${seqPath}.backgroundColor`, '必须为颜色字符串');
  }

  const tracks = sequence.tracks;
  const clipIds = new Set<string>();
  if (!Array.isArray(tracks)) {
    push(`${seqPath}.tracks`, '必须为数组');
  } else {
    const indexes = new Set<number>();
    tracks.forEach((track, trackIndex) => {
      const trackPath = `${seqPath}.tracks[${trackIndex}]`;
      if (!isRecord(track)) {
        push(trackPath, '必须是对象');
        return;
      }
      if (typeof track.id !== 'string' || track.id === '') push(`${trackPath}.id`, '缺少轨道 ID');
      if (!TRACK_KINDS.includes(String(track.kind))) {
        push(`${trackPath}.kind`, '必须为 video/audio/text/subtitle/adjustment');
      }
      if (!isFiniteNumber(track.index)) push(`${trackPath}.index`, '必须为数字');
      else if (indexes.has(track.index)) push(`${trackPath}.index`, `轨道序号重复：${track.index}`);
      else indexes.add(track.index);
      if (
        track.gain !== undefined &&
        (!isFiniteNumber(track.gain) || track.gain < 0 || track.gain > 4)
      ) {
        push(`${trackPath}.gain`, '必须在 0~4 之间');
      }

      const clips = track.clips;
      if (!Array.isArray(clips)) {
        push(`${trackPath}.clips`, '必须为数组');
        return;
      }
      let previousEnd = -1;
      clips.forEach((clip, clipIndex) => {
        const clipPath = `${trackPath}.clips[${clipIndex}]`;
        const range = validateClip(clip, clipPath, assetIds, push);
        if (isRecord(clip) && typeof clip.id === 'string') {
          if (clipIds.has(clip.id)) push(`${clipPath}.id`, `片段 ID 重复：${clip.id}`);
          else clipIds.add(clip.id);
        }
        if (!range) return;
        if (range.startUs < previousEnd) {
          push(`${clipPath}.timelineStartUs`, '与同轨前一片段重叠');
        }
        previousEnd = Math.max(previousEnd, range.endUs);
      });
    });
  }

  if (sequence.markers !== undefined) {
    if (!Array.isArray(sequence.markers)) {
      push(`${seqPath}.markers`, '必须为数组');
    } else {
      sequence.markers.forEach((marker, index) => {
        if (!isRecord(marker) || !isFiniteNumber(marker.timeUs) || marker.timeUs < 0) {
          push(`${seqPath}.markers[${index}].timeUs`, '必须为非负数');
        }
      });
    }
  }

  if (sequence.transitions !== undefined) {
    if (!Array.isArray(sequence.transitions)) {
      push(`${seqPath}.transitions`, '必须为数组');
    } else {
      sequence.transitions.forEach((transition, index) => {
        const path = `${seqPath}.transitions[${index}]`;
        if (!isRecord(transition)) {
          push(path, '必须是对象');
          return;
        }
        if (!['fade', 'wipe', 'dissolve'].includes(String(transition.type))) {
          push(`${path}.type`, '必须为 fade/wipe/dissolve');
        }
        if (!isFiniteNumber(transition.durationUs) || transition.durationUs <= 0) {
          push(`${path}.durationUs`, '必须为正数');
        }
        for (const side of ['fromClipId', 'toClipId'] as const) {
          if (typeof transition[side] !== 'string' || !clipIds.has(transition[side] as string)) {
            push(`${path}.${side}`, '必须引用同一序列中存在的片段');
          }
        }
      });
    }
  }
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

  const sequences = doc.sequences;
  if (!Array.isArray(sequences) || sequences.length === 0) {
    push('sequences', '至少需要一个序列');
  } else {
    const sequenceIds = new Set<string>();
    sequences.forEach((sequence, index) => {
      const path = `sequences[${index}]`;
      if (isRecord(sequence) && typeof sequence.id === 'string') {
        if (sequenceIds.has(sequence.id)) push(`${path}.id`, `序列 ID 重复：${sequence.id}`);
        else sequenceIds.add(sequence.id);
      }
      validateSequence(sequence, path, assetIds, push);
    });
  }

  if (!Array.isArray(doc.exportPresets) || doc.exportPresets.length === 0) {
    push('exportPresets', '至少需要一个导出预设');
  } else {
    doc.exportPresets.forEach((preset, index) => {
      const path = `exportPresets[${index}]`;
      if (!isRecord(preset)) {
        push(path, '必须是对象');
        return;
      }
      if (!['auto', 'hardware', 'software'].includes(String(preset.encoderPreference))) {
        push(`${path}.encoderPreference`, '必须为 auto/hardware/software');
      }
      if (typeof preset.subtitlesBurned !== 'boolean') {
        push(`${path}.subtitlesBurned`, '必须为布尔值');
      }
    });
  }

  if (doc.settings !== undefined) {
    if (!isRecord(doc.settings)) {
      push('settings', '必须是对象');
    } else if (!PREVIEW_QUALITIES.includes(String(doc.settings.previewQuality))) {
      push('settings.previewQuality', '必须为 full/half/quarter');
    }
  }

  if (doc.aiJobs !== undefined && !Array.isArray(doc.aiJobs)) {
    push('aiJobs', '必须为数组');
  }

  return issues;
}

export function isProjectDoc(doc: unknown): doc is ProjectDoc {
  return validateProject(doc).length === 0;
}
