/**
 * Canvas2D 预览渲染适配器。
 * 只消费 CompositionFrame，不读 store、不修改文档（见 docs/architecture.md ADR-007）。
 */

import type { EffectInstance, MaskInstance } from '@videostudio/core';
import type { CompositionFrame, FrameLayer } from './frame.js';

export interface FrameSource {
  source: CanvasImageSource;
  width: number;
  height: number;
}

/** 由调用方提供素材帧来源（video/image 元素）；缺失时返回 null，渲染层跳过而不是伪造画面。 */
export type FrameSourceProvider = (assetId: string, clipId?: string) => FrameSource | null;

export interface Placement {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotationDeg: number;
  opacity: number;
}

export function computePlacement(
  layer: FrameLayer,
  frameWidth: number,
  frameHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): Placement {
  let width: number;
  let height: number;

  if (layer.fit === 'fill') {
    width = frameWidth;
    height = frameHeight;
  } else {
    const scaleX = frameWidth / sourceWidth;
    const scaleY = frameHeight / sourceHeight;
    const scale = layer.fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
    width = sourceWidth * scale;
    height = sourceHeight * scale;
  }

  return {
    centerX: layer.transform.x * frameWidth,
    centerY: layer.transform.y * frameHeight,
    width: width * layer.transform.scale,
    height: height * layer.transform.scale,
    rotationDeg: layer.transform.rotationDeg,
    opacity: layer.transform.opacity,
  };
}

function effectNumber(effect: EffectInstance, key: string, fallback: number): number {
  const value = effect.params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function effectString(effect: EffectInstance, key: string, fallback: string): string {
  const value = effect.params[key];
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** 解析 #rrggbb 颜色；非法输入返回 null（调用方据此放弃抠像而不是伪造结果）。 */
export function parseHexColor(value: string): RgbColor | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const hex = match[1]!;
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  };
}

function chromaUv(color: RgbColor): { u: number; v: number } {
  // BT.601：色度取 0~255 偏移值，与 FFmpeg chromakey 的内部口径一致。
  const y = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;
  return {
    u: 128 + 0.492 * (color.b - y),
    v: 128 + 0.877 * (color.r - y),
  };
}

/**
 * 抠像透明度：按 YUV 色度距离近似 FFmpeg `chromakey`。
 * similarity 以内全透明，similarity~similarity+blend 线性过渡，其余保持不透明。
 * 预览为近似实现，不保证与导出逐像素一致。
 */
export function chromaKeyAlpha(
  pixel: RgbColor,
  key: RgbColor,
  similarity: number,
  blend: number,
): number {
  const pixelUv = chromaUv(pixel);
  const keyUv = chromaUv(key);
  const distance = Math.hypot(pixelUv.u - keyUv.u, pixelUv.v - keyUv.v) / 255;
  const threshold = Math.max(0, similarity);
  const soft = Math.max(0, blend);
  if (distance <= threshold) return 0;
  if (soft > 0 && distance < threshold + soft) return (distance - threshold) / soft;
  return 1;
}

/** 抠像处理画布按片段复用，避免每帧新建 canvas；超过上限时降采样处理。 */
const chromaCanvasCache = new Map<string, HTMLCanvasElement>();
const CHROMA_MAX_EDGE = 1920;

function applyChromaKey(
  source: CanvasImageSource,
  layer: FrameLayer,
  effect: EffectInstance,
  width: number,
  height: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || width < 1 || height < 1) return null;
  const key = parseHexColor(effectString(effect, 'color', '#00ff00'));
  if (!key) return null;

  const limit = Math.min(1, CHROMA_MAX_EDGE / Math.max(width, height));
  const pixelWidth = Math.max(1, Math.round(width * limit));
  const pixelHeight = Math.max(1, Math.round(height * limit));
  let canvas = chromaCanvasCache.get(layer.clipId);
  if (!canvas) {
    canvas = document.createElement('canvas');
    chromaCanvasCache.set(layer.clipId, canvas);
  }
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  ctx.drawImage(source, 0, 0, pixelWidth, pixelHeight);

  try {
    const image = ctx.getImageData(0, 0, pixelWidth, pixelHeight);
    const data = image.data;
    const similarity = effectNumber(effect, 'similarity', 0.1);
    const blend = effectNumber(effect, 'blend', 0.05);
    for (let index = 0; index < data.length; index += 4) {
      const alpha = chromaKeyAlpha(
        { r: data[index]!, g: data[index + 1]!, b: data[index + 2]! },
        key,
        similarity,
        blend,
      );
      if (alpha < 1) data[index + 3] = Math.round(data[index + 3]! * alpha);
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  } catch {
    // 画布被跨域污染时无法逐像素处理；返回 null，调用方直接绘制原画面并保持其他效果。
    return null;
  }
}

/** Canvas 预览支持的 CSS 滤镜；色温与抠像另行处理。 */
function cssFilter(effects: readonly EffectInstance[], frameHeight: number): string {
  const parts: string[] = [];
  for (const effect of effects) {
    if (!effect.enabled) continue;
    switch (effect.effectType) {
      case 'brightness':
        parts.push(`brightness(${effectNumber(effect, 'value', 1).toFixed(3)})`);
        break;
      case 'contrast':
        parts.push(`contrast(${effectNumber(effect, 'value', 1).toFixed(3)})`);
        break;
      case 'saturation':
        parts.push(`saturate(${effectNumber(effect, 'value', 1).toFixed(3)})`);
        break;
      case 'blur': {
        const sigma = effectNumber(effect, 'value', 0) * (frameHeight / 1080);
        if (sigma > 0) parts.push(`blur(${sigma.toFixed(2)}px)`);
        break;
      }
      default:
        break;
    }
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

/** 色温用半透明叠加近似（预览与 FFmpeg colortemperature 不保证逐像素一致）。 */
function drawTemperature(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  placement: Placement,
  keyed: boolean,
  opacityFactor = layer.opacity,
): void {
  const effect = layer.effects.find((item) => item.enabled && item.effectType === 'temperature');
  if (!effect) return;
  const kelvin = effectNumber(effect, 'value', 6500);
  const delta = (kelvin - 6500) / 3500;
  if (Math.abs(delta) < 0.02) return;
  ctx.save();
  ctx.globalAlpha = Math.min(0.25, Math.abs(delta) * 0.2) * opacityFactor;
  // 抠像后改用 source-atop，避免色温覆盖已经透明的区域。
  ctx.globalCompositeOperation = keyed ? 'source-atop' : 'overlay';
  ctx.fillStyle = delta > 0 ? '#ff9a3c' : '#3c9aff';
  ctx.fillRect(
    placement.centerX - placement.width / 2,
    placement.centerY - placement.height / 2,
    placement.width,
    placement.height,
  );
  ctx.restore();
}

const SUPPORTED_MASK_TYPES = new Set(['rectangle', 'ellipse', 'linear-gradient']);
const layerCanvasCache = new Map<string, HTMLCanvasElement>();
const maskCanvasCache = new Map<string, HTMLCanvasElement>();

/** 取一块按片段复用的离屏画布；尺寸变化时就地调整。 */
function cachedCanvas(
  cache: Map<string, HTMLCanvasElement>,
  key: string,
  width: number,
  height: number,
): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const pixelWidth = Math.max(1, Math.round(width));
  const pixelHeight = Math.max(1, Math.round(height));
  let canvas = cache.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    cache.set(key, canvas);
  }
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  return canvas.getContext('2d');
}

/** 绘制单个蒙版形状（白色 = 保留）；羽化用 blur 近似。 */
function paintMaskShape(
  ctx: CanvasRenderingContext2D,
  mask: MaskInstance,
  width: number,
  height: number,
  featherPx: number,
): void {
  const soft = Math.min(1, Math.max(0, mask.feather));
  if (mask.type === 'linear-gradient') {
    const from = mask.points[0] ?? { x: 0.5, y: 0 };
    const to = mask.points[1] ?? { x: 0.5, y: 1 };
    const gradient = ctx.createLinearGradient(
      from.x * width,
      from.y * height,
      to.x * width,
      to.y * height,
    );
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(Math.max(0, 1 - soft), 'rgba(255,255,255,1)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const halfWidth = Math.max(1, (mask.size.width / 2 + mask.expansion) * width);
  const halfHeight = Math.max(1, (mask.size.height / 2 + mask.expansion) * height);
  ctx.save();
  ctx.filter = featherPx > 0.5 ? `blur(${featherPx.toFixed(2)}px)` : 'none';
  ctx.translate(mask.position.x * width, mask.position.y * height);
  if (mask.rotationDeg !== 0) ctx.rotate((mask.rotationDeg * Math.PI) / 180);
  ctx.fillStyle = '#ffffff';
  if (mask.type === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(0, 0, halfWidth, halfHeight, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
  }
  ctx.restore();
}

/** 多蒙版按顺序取交集；反转蒙版用 destination-out 挖洞。 */
function applyMasks(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  width: number,
  height: number,
): void {
  const masks = layer.masks.filter((mask) => SUPPORTED_MASK_TYPES.has(mask.type));
  if (masks.length === 0) return;
  const maskCtx = cachedCanvas(maskCanvasCache, layer.clipId, width, height);
  if (!maskCtx) return;
  for (const mask of masks) {
    maskCtx.clearRect(0, 0, maskCtx.canvas.width, maskCtx.canvas.height);
    maskCtx.save();
    // 蒙版不透明度直接作用在形状 alpha 上，再与图层 alpha 相乘。
    maskCtx.globalAlpha = Math.min(1, Math.max(0, mask.opacity));
    paintMaskShape(
      maskCtx,
      mask,
      maskCtx.canvas.width,
      maskCtx.canvas.height,
      Math.max(0, mask.feather) * Math.min(width, height),
    );
    maskCtx.restore();
    ctx.save();
    ctx.globalCompositeOperation = mask.inverted ? 'destination-out' : 'destination-in';
    ctx.drawImage(maskCtx.canvas, 0, 0, maskCtx.canvas.width, maskCtx.canvas.height);
    ctx.restore();
  }
}

function clipForWipe(ctx: CanvasRenderingContext2D, layer: FrameLayer, frame: CompositionFrame): void {
  const fraction = Math.min(layer.wipeIn, layer.wipeOut);
  if (fraction >= 0.999) return;
  ctx.beginPath();
  ctx.rect(0, 0, frame.width * Math.max(0, fraction), frame.height);
  ctx.clip();
}

function drawMediaLayer(
  ctx: CanvasRenderingContext2D,
  layer: FrameLayer,
  frame: CompositionFrame,
  resolveSource: FrameSourceProvider,
): void {
  if (!layer.assetId) return;
  const resolved = resolveSource(layer.assetId, layer.clipId);
  if (!resolved) return;

  const placement = computePlacement(layer, frame.width, frame.height, resolved.width, resolved.height);
  const keyEffect =
    layer.effects.find((item) => item.enabled && item.effectType === 'chroma-key') ?? null;
  let source: CanvasImageSource = resolved.source;
  if (keyEffect) {
    const keyed = applyChromaKey(resolved.source, layer, keyEffect, placement.width, placement.height);
    if (keyed) source = keyed;
  }
  const hasMask = layer.masks.some((mask) => SUPPORTED_MASK_TYPES.has(mask.type));

  ctx.save();
  clipForWipe(ctx, layer, frame);
  ctx.globalAlpha = layer.opacity;
  ctx.translate(placement.centerX, placement.centerY);
  if (placement.rotationDeg !== 0) {
    ctx.rotate((placement.rotationDeg * Math.PI) / 180);
  }

  if (hasMask) {
    // 有蒙版时先画到离屏画布，再按蒙版裁切；离屏不重复乘图层透明度。
    const width = Math.max(1, Math.round(placement.width));
    const height = Math.max(1, Math.round(placement.height));
    const offCtx = cachedCanvas(layerCanvasCache, layer.clipId, width, height);
    if (offCtx) {
      offCtx.clearRect(0, 0, width, height);
      offCtx.save();
      offCtx.filter = cssFilter(layer.effects, frame.height);
      offCtx.drawImage(source, 0, 0, width, height);
      offCtx.filter = 'none';
      offCtx.restore();
      drawTemperature(
        offCtx,
        layer,
        { centerX: width / 2, centerY: height / 2, width, height, rotationDeg: 0, opacity: 1 },
        keyEffect !== null,
        1,
      );
      applyMasks(offCtx, layer, width, height);
      ctx.drawImage(offCtx.canvas, -width / 2, -height / 2, width, height);
      ctx.restore();
      return;
    }
  }

  ctx.filter = cssFilter(layer.effects, frame.height);
  ctx.drawImage(source, -placement.width / 2, -placement.height / 2, placement.width, placement.height);
  ctx.filter = 'none';
  ctx.restore();
  drawTemperature(ctx, layer, placement, keyEffect !== null);
}

function drawTextLayer(ctx: CanvasRenderingContext2D, layer: FrameLayer, frame: CompositionFrame): void {
  const text = layer.text;
  if (!text || text.content === '') return;

  const scale = frame.height / 1080;
  const fontSize = text.fontSizePx * scale;
  const lineHeight = fontSize * text.lineHeight;
  const lines = text.content.split('\n');

  ctx.save();
  clipForWipe(ctx, layer, frame);
  ctx.globalAlpha = layer.opacity * (layer.textAnimation?.alpha ?? 1);
  ctx.font = `${text.fontWeight} ${fontSize}px "${text.fontFamily}", sans-serif`;
  ctx.textAlign = text.align;
  ctx.textBaseline = 'middle';
  ctx.translate(
    layer.transform.x * frame.width,
    layer.transform.y * frame.height + (layer.textAnimation?.offsetY ?? 0) * frame.height,
  );
  if (layer.transform.rotationDeg !== 0) {
    ctx.rotate((layer.transform.rotationDeg * Math.PI) / 180);
  }
  ctx.scale(layer.transform.scale, layer.transform.scale);

  const startY = -((lines.length - 1) * lineHeight) / 2;

  if (text.backgroundColor) {
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
    ctx.fillStyle = text.backgroundColor;
    ctx.fillRect(-widest / 2 - 8, startY - lineHeight / 2, widest + 16, lineHeight * lines.length);
  }

  lines.forEach((line, index) => {
    const y = startY + index * lineHeight;
    if (text.shadowColor) {
      ctx.shadowColor = text.shadowColor;
      const offset = (text.shadowOffsetPx ?? 2) * scale;
      ctx.shadowOffsetX = offset;
      ctx.shadowOffsetY = offset;
      ctx.shadowBlur = 0;
    }
    if (text.strokeColor && text.strokeWidthPx > 0) {
      ctx.strokeStyle = text.strokeColor;
      ctx.lineWidth = text.strokeWidthPx * scale;
      ctx.strokeText(line, 0, y);
    }
    ctx.fillStyle = text.color;
    ctx.fillText(line, 0, y);
    ctx.shadowColor = 'transparent';
  });
  ctx.restore();
}

/** 绘制单帧；缺失素材层被跳过，画布保留背景色。 */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  frame: CompositionFrame,
  resolveSource: FrameSourceProvider,
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = frame.background;
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.restore();

  for (const layer of frame.layers) {
    if (layer.kind === 'text') {
      drawTextLayer(ctx, layer, frame);
      continue;
    }
    if (layer.kind === 'solid') {
      ctx.save();
      clipForWipe(ctx, layer, frame);
      ctx.globalAlpha = layer.opacity;
      ctx.fillStyle = layer.color ?? '#000000';
      ctx.fillRect(0, 0, frame.width, frame.height);
      ctx.restore();
      continue;
    }
    drawMediaLayer(ctx, layer, frame, resolveSource);
  }
}
