/**
 * 变换关键帧求值与编辑（纯函数）。
 * 时间约定：相对片段起点（见 docs/PROJECT_MODEL.md §3.9），点外夹取首末值。
 */

import type {
  Clip,
  InterpolationKind,
  KeyframePoint,
  KeyframeTrack,
  MaskInstance,
  Transform,
} from './project.js';

/** 首版支持的关键帧参数；与 Transform 字段一一对应。 */
export const TRANSFORM_KEYFRAME_PARAMS = [
  'positionX',
  'positionY',
  'scale',
  'rotation',
  'opacity',
] as const;

export type TransformKeyframeParam = (typeof TRANSFORM_KEYFRAME_PARAMS)[number];

const PARAM_LABELS: Record<TransformKeyframeParam, string> = {
  positionX: '水平位置',
  positionY: '垂直位置',
  scale: '缩放',
  rotation: '旋转',
  opacity: '不透明度',
};

export function isTransformKeyframeParam(param: string): param is TransformKeyframeParam {
  return (TRANSFORM_KEYFRAME_PARAMS as readonly string[]).includes(param);
}

export function keyframeParamLabel(param: string): string {
  return isTransformKeyframeParam(param) ? PARAM_LABELS[param] : param;
}

/** 三次贝塞尔缓动（CSS cubic-bezier 口径），x 轴用二分求解。 */
function cubicBezier(progress: number, handles?: [number, number, number, number]): number {
  const [x1, y1, x2, y2] = handles ?? [0.42, 0, 0.58, 1];
  const curve = (t: number, a1: number, a2: number): number => {
    const inv = 1 - t;
    return 3 * inv * inv * t * a1 + 3 * inv * t * t * a2 + t * t * t;
  };
  let low = 0;
  let high = 1;
  let t = progress;
  for (let i = 0; i < 20; i += 1) {
    const x = curve(t, x1, x2);
    if (Math.abs(x - progress) < 1e-4) break;
    if (x < progress) low = t;
    else high = t;
    t = (low + high) / 2;
  }
  return curve(t, y1, y2);
}

function applyEasing(
  kind: InterpolationKind,
  progress: number,
  handles?: [number, number, number, number],
): number {
  switch (kind) {
    case 'easeIn':
      return progress * progress;
    case 'easeOut':
      return 1 - (1 - progress) * (1 - progress);
    case 'easeInOut':
      return progress * progress * (3 - 2 * progress);
    case 'bezier':
      return cubicBezier(progress, handles);
    default:
      return progress;
  }
}

/** 求值单条轨迹；无关键帧时返回 null，由调用方保留静态值。 */
export function evaluateKeyframeTrack(track: KeyframeTrack, timeUs: number): number | null {
  if (track.points.length === 0) return null;
  const points = [...track.points].sort((a, b) => a.tUs - b.tUs);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (timeUs <= first.tUs) return first.value;
  if (timeUs >= last.tUs) return last.value;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    if (timeUs < from.tUs || timeUs > to.tUs) continue;
    const span = to.tUs - from.tUs;
    if (span <= 0) return to.value;
    const progress = applyEasing(from.interp, (timeUs - from.tUs) / span, from.handles);
    return from.value + (to.value - from.value) * progress;
  }
  return last.value;
}

/** 与预览一致的关键帧取值夹取，导出计划也复用它。 */
export function clampKeyframeValue(param: TransformKeyframeParam, value: number): number {
  if (!Number.isFinite(value)) return value;
  switch (param) {
    case 'positionX':
    case 'positionY':
    case 'opacity':
      return Math.min(1, Math.max(0, value));
    case 'scale':
      return Math.min(4, Math.max(0.05, value));
    default:
      return value;
  }
}

/** 蒙版参数关键帧；与 MaskInstance 字段对应。 */
export const MASK_KEYFRAME_PARAMS = [
  'positionX',
  'positionY',
  'sizeWidth',
  'sizeHeight',
  'rotation',
  'feather',
  'expansion',
  'opacity',
] as const;

export type MaskKeyframeParam = (typeof MASK_KEYFRAME_PARAMS)[number];

const MASK_PARAM_LABELS: Record<MaskKeyframeParam, string> = {
  positionX: '中心 X',
  positionY: '中心 Y',
  sizeWidth: '宽度',
  sizeHeight: '高度',
  rotation: '旋转',
  feather: '羽化',
  expansion: '扩展',
  opacity: '不透明度',
};

export function isMaskKeyframeParam(param: string): param is MaskKeyframeParam {
  return (MASK_KEYFRAME_PARAMS as readonly string[]).includes(param);
}

export function maskKeyframeParamLabel(param: string): string {
  return isMaskKeyframeParam(param) ? MASK_PARAM_LABELS[param] : param;
}

/** 蒙版关键帧取值夹取：位置/尺寸/羽化/不透明度 0~1，扩展 -1~1。 */
export function clampMaskKeyframeValue(param: MaskKeyframeParam, value: number): number {
  if (!Number.isFinite(value)) return value;
  if (param === 'rotation') return value;
  if (param === 'expansion') return Math.min(1, Math.max(-1, value));
  return Math.min(1, Math.max(0, value));
}

/** 读取蒙版当前参数值，供关键帧采集与 UI 显示。 */
export function maskParamValue(mask: MaskInstance, param: MaskKeyframeParam): number {
  switch (param) {
    case 'positionX':
      return mask.position.x;
    case 'positionY':
      return mask.position.y;
    case 'sizeWidth':
      return mask.size.width;
    case 'sizeHeight':
      return mask.size.height;
    case 'rotation':
      return mask.rotationDeg;
    case 'feather':
      return mask.feather;
    case 'expansion':
      return mask.expansion;
    default:
      return mask.opacity;
  }
}

/** 蒙版在片段内相对时间的关键帧求值；未打关键帧的参数保持静态值。 */
export function animatedMask(mask: MaskInstance, timeUsInClip: number): MaskInstance {
  if (mask.keyframes.length === 0) return mask;
  const position = { ...mask.position };
  const size = { ...mask.size };
  let rotationDeg = mask.rotationDeg;
  let feather = mask.feather;
  let expansion = mask.expansion;
  let opacity = mask.opacity;

  for (const track of mask.keyframes) {
    if (!isMaskKeyframeParam(track.param)) continue;
    const value = evaluateKeyframeTrack(track, timeUsInClip);
    if (value === null) continue;
    const clamped = clampMaskKeyframeValue(track.param, value);
    switch (track.param) {
      case 'positionX':
        position.x = clamped;
        break;
      case 'positionY':
        position.y = clamped;
        break;
      case 'sizeWidth':
        size.width = clamped;
        break;
      case 'sizeHeight':
        size.height = clamped;
        break;
      case 'rotation':
        rotationDeg = clamped;
        break;
      case 'feather':
        feather = clamped;
        break;
      case 'expansion':
        expansion = clamped;
        break;
      default:
        opacity = clamped;
    }
  }

  return { ...mask, position, size, rotationDeg, feather, expansion, opacity };
}

function applyParam(transform: Transform, param: TransformKeyframeParam, value: number): Transform {
  switch (param) {
    case 'positionX':
      return { ...transform, x: value };
    case 'positionY':
      return { ...transform, y: value };
    case 'scale':
      return { ...transform, scale: value };
    case 'rotation':
      return { ...transform, rotationDeg: value };
    case 'opacity':
      return { ...transform, opacity: value };
    default:
      return transform;
  }
}

export function hasTransformKeyframes(clip: Clip): boolean {
  return clip.keyframes.some((track) => isTransformKeyframeParam(track.param));
}

/** 片段内相对时间 → 有效变换；静态值作为未打关键帧参数的兜底。 */
export function animatedTransform(clip: Clip, timeUsInClip: number): Transform {
  let transform = clip.transform;
  for (const track of clip.keyframes) {
    if (!isTransformKeyframeParam(track.param)) continue;
    const value = evaluateKeyframeTrack(track, timeUsInClip);
    if (value === null) continue;
    transform = applyParam(transform, track.param, clampKeyframeValue(track.param, value));
  }
  return transform;
}

/** 通用插点：不做域夹取，供变换与蒙版各自封装。 */
export function upsertKeyframeAt(
  keyframes: readonly KeyframeTrack[],
  param: string,
  tUs: number,
  value: number,
  interp: InterpolationKind = 'linear',
): KeyframeTrack[] {
  const time = Math.max(0, Math.round(tUs));
  const track = keyframes.find((item) => item.param === param);
  if (!track) {
    return [
      ...keyframes.map((item) => ({ ...item, points: [...item.points] })),
      { param, points: [{ tUs: time, value, interp }] },
    ];
  }
  const points = track.points.filter((point) => point.tUs !== time);
  points.push({ tUs: time, value, interp });
  points.sort((a, b) => a.tUs - b.tUs);
  return keyframes.map((item) =>
    item.param === param ? { ...item, points } : { ...item, points: [...item.points] },
  );
}

/** 在指定时间插入或替换变换关键帧；返回新的轨迹数组，不修改入参。 */
export function upsertKeyframe(
  keyframes: readonly KeyframeTrack[],
  param: TransformKeyframeParam,
  tUs: number,
  value: number,
  interp: InterpolationKind = 'linear',
): KeyframeTrack[] {
  return upsertKeyframeAt(keyframes, param, tUs, clampKeyframeValue(param, value), interp);
}

/** 删除某条轨迹上的一个时间点；轨迹为空时一并移除。 */
export function removeKeyframe(
  keyframes: readonly KeyframeTrack[],
  param: string,
  tUs: number,
): KeyframeTrack[] {
  return keyframes
    .map((track) =>
      track.param === param
        ? { ...track, points: track.points.filter((point) => point.tUs !== Math.round(tUs)) }
        : { ...track, points: [...track.points] },
    )
    .filter((track) => track.points.length > 0);
}

export function hasKeyframeTrack(clip: Clip, param: TransformKeyframeParam): boolean {
  return clip.keyframes.some((track) => track.param === param && track.points.length > 0);
}

/** 按时间排序的只读点集，供 UI 与导出计划使用。 */
export function sortedPoints(track: KeyframeTrack): KeyframePoint[] {
  return [...track.points].sort((a, b) => a.tUs - b.tUs);
}
