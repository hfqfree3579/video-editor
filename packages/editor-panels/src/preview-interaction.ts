/**
 * 预览画面上的画中画交互：命中测试、变换换算与选框绘制。
 * 只处理视频/图片图层；文字与纯色仍在属性检查器里调整。
 * 纯函数部分不依赖 DOM，便于单测。
 */

import type { Transform } from '@videostudio/core';
import {
  computePlacement,
  type CompositionFrame,
  type FrameLayer,
  type FrameSourceProvider,
} from '@videostudio/renderer';

export interface LayerBox {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotationDeg: number;
}

export type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'rotate';

/** 手柄命中半径（画布帧坐标下的基准值，调用方按显示缩放换算）。 */
export const HANDLE_RADIUS = 9;
/** 旋转手柄到顶边中点的距离（同上，按显示缩放换算）。 */
export const ROTATE_HANDLE_OFFSET = 26;

const MIN_SCALE = 0.05;
const MAX_SCALE = 4;

interface CornerSpec {
  handle: DragHandle;
  sx: -1 | 1;
  sy: -1 | 1;
}

const CORNERS: readonly CornerSpec[] = [
  { handle: 'nw', sx: -1, sy: -1 },
  { handle: 'ne', sx: 1, sy: -1 },
  { handle: 'sw', sx: -1, sy: 1 },
  { handle: 'se', sx: 1, sy: 1 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 计算可交互图层在画布中的外框；素材帧未就绪时返回 null，避免用错误尺寸命中。 */
export function layerBoxFor(
  layer: FrameLayer,
  frame: CompositionFrame,
  resolveSource: FrameSourceProvider,
): LayerBox | null {
  if (layer.kind !== 'video' && layer.kind !== 'image') return null;
  if (!layer.assetId) return null;
  const resolved = resolveSource(layer.assetId, layer.clipId);
  if (!resolved) return null;
  const placement = computePlacement(layer, frame.width, frame.height, resolved.width, resolved.height);
  return {
    centerX: placement.centerX,
    centerY: placement.centerY,
    width: placement.width,
    height: placement.height,
    rotationDeg: placement.rotationDeg,
  };
}

/** 画布坐标 → 图层未旋转的局部坐标（原点为图层中心）。 */
export function toLayerLocal(box: LayerBox, x: number, y: number): { x: number; y: number } {
  const radians = (box.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = x - box.centerX;
  const dy = y - box.centerY;
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

function rotatePoint(x: number, y: number, degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** 命中测试：优先旋转手柄，其次四角缩放手柄，最后是内部移动。 */
export function hitTestLayer(
  box: LayerBox,
  x: number,
  y: number,
  radius = HANDLE_RADIUS,
  rotateOffset = ROTATE_HANDLE_OFFSET,
): DragHandle | null {
  const local = toLayerLocal(box, x, y);
  const rotateHandleY = -box.height / 2 - rotateOffset;
  if (Math.hypot(local.x, local.y - rotateHandleY) <= radius) return 'rotate';
  for (const corner of CORNERS) {
    const handleX = (corner.sx * box.width) / 2;
    const handleY = (corner.sy * box.height) / 2;
    if (Math.hypot(local.x - handleX, local.y - handleY) <= radius) return corner.handle;
  }
  if (Math.abs(local.x) <= box.width / 2 && Math.abs(local.y) <= box.height / 2) return 'move';
  return null;
}

/** 拖动移动：按画布尺寸换算为归一化中心坐标并夹在画布内。 */
export function moveTransform(
  start: Transform,
  dx: number,
  dy: number,
  frameWidth: number,
  frameHeight: number,
): Transform {
  return {
    ...start,
    x: clamp(start.x + dx / Math.max(1, frameWidth), 0, 1),
    y: clamp(start.y + dy / Math.max(1, frameHeight), 0, 1),
  };
}

/**
 * 角点缩放：对角保持不动，等比缩放。
 * 返回的 scale 与中心坐标可直接写入 transform。
 */
export function scaleTransform(
  box: LayerBox,
  start: Transform,
  handle: DragHandle,
  pointerX: number,
  pointerY: number,
  frameWidth: number,
  frameHeight: number,
): Transform {
  const corner = CORNERS.find((item) => item.handle === handle);
  if (!corner || box.width <= 0 || box.height <= 0) return start;

  const local = toLayerLocal(box, pointerX, pointerY);
  const anchorX = (-corner.sx * box.width) / 2;
  const anchorY = (-corner.sy * box.height) / 2;
  const widthRatio = Math.abs(local.x - anchorX) / box.width;
  const heightRatio = Math.abs(local.y - anchorY) / box.height;
  const factor = clamp(Math.max(widthRatio, heightRatio), 0.1, 10);
  const scale = clamp(start.scale * factor, MIN_SCALE, MAX_SCALE);
  const applied = scale / start.scale;

  const anchor = rotatePoint(anchorX, anchorY, box.rotationDeg);
  const anchorCanvasX = box.centerX + anchor.x;
  const anchorCanvasY = box.centerY + anchor.y;
  const next = rotatePoint(
    (corner.sx * box.width * applied) / 2,
    (corner.sy * box.height * applied) / 2,
    box.rotationDeg,
  );

  return {
    ...start,
    scale,
    x: clamp((anchorCanvasX + next.x) / Math.max(1, frameWidth), 0, 1),
    y: clamp((anchorCanvasY + next.y) / Math.max(1, frameHeight), 0, 1),
  };
}

/** 旋转：按指针绕中心的角度差累加，结果规范到 -180~180。 */
export function rotateTransform(
  start: Transform,
  centerX: number,
  centerY: number,
  startAngle: number,
  pointerX: number,
  pointerY: number,
): Transform {
  const angle = Math.atan2(pointerY - centerY, pointerX - centerX);
  const delta = ((angle - startAngle) * 180) / Math.PI;
  const normalized = ((((start.rotationDeg + delta + 180) % 360) + 360) % 360) - 180;
  return { ...start, rotationDeg: Math.round(normalized * 10) / 10 };
}

/** 命中手柄对应的鼠标光标。 */
export function cursorFor(handle: DragHandle | null): string {
  switch (handle) {
    case 'move':
      return 'move';
    case 'rotate':
      return 'grab';
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    default:
      return 'default';
  }
}

/** 在画面上绘制选中图层的选框与手柄；viewScale 用于让手柄在缩放预览时保持可点。 */
export function drawSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  frame: CompositionFrame,
  clipId: string,
  resolveSource: FrameSourceProvider,
  viewScale = 1,
): void {
  const layer = frame.layers.find((item) => item.clipId === clipId);
  if (!layer) return;
  const box = layerBoxFor(layer, frame, resolveSource);
  if (!box) return;

  const accent = '#4da3ff';
  const handleSize = 9 * viewScale;
  const rotateOffset = ROTATE_HANDLE_OFFSET * viewScale;

  ctx.save();
  ctx.translate(box.centerX, box.centerY);
  ctx.rotate((box.rotationDeg * Math.PI) / 180);
  ctx.lineWidth = 1.5 * viewScale;
  ctx.strokeStyle = accent;
  ctx.setLineDash([6 * viewScale, 4 * viewScale]);
  ctx.strokeRect(-box.width / 2, -box.height / 2, box.width, box.height);
  ctx.setLineDash([]);

  // 旋转手柄：顶边中点向上引一条短线。
  ctx.beginPath();
  ctx.moveTo(0, -box.height / 2);
  ctx.lineTo(0, -box.height / 2 - rotateOffset);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -box.height / 2 - rotateOffset, handleSize / 2, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();

  for (const corner of CORNERS) {
    const x = (corner.sx * box.width) / 2;
    const y = (corner.sy * box.height) / 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - handleSize / 2, y - handleSize / 2, handleSize, handleSize);
    ctx.strokeRect(x - handleSize / 2, y - handleSize / 2, handleSize, handleSize);
  }
  ctx.restore();
}
