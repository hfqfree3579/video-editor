/**
 * Canvas2D 预览渲染适配器。
 * 只消费 CompositionFrame，不读 store、不修改文档（见 docs/architecture.md ADR-007）。
 */

import type { EffectInstance } from '@videostudio/core';
import type { CompositionFrame, FrameLayer } from './frame.js';

export interface FrameSource {
  source: CanvasImageSource;
  width: number;
  height: number;
}

/** 由调用方提供素材帧来源（video/image 元素）；缺失时返回 null，渲染层跳过而不是伪造画面。 */
export type FrameSourceProvider = (assetId: string) => FrameSource | null;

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
function drawTemperature(ctx: CanvasRenderingContext2D, layer: FrameLayer, placement: Placement): void {
  const effect = layer.effects.find((item) => item.enabled && item.effectType === 'temperature');
  if (!effect) return;
  const kelvin = effectNumber(effect, 'value', 6500);
  const delta = (kelvin - 6500) / 3500;
  if (Math.abs(delta) < 0.02) return;
  ctx.save();
  ctx.globalAlpha = Math.min(0.25, Math.abs(delta) * 0.2) * layer.opacity;
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = delta > 0 ? '#ff9a3c' : '#3c9aff';
  ctx.fillRect(
    placement.centerX - placement.width / 2,
    placement.centerY - placement.height / 2,
    placement.width,
    placement.height,
  );
  ctx.restore();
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
  const resolved = resolveSource(layer.assetId);
  if (!resolved) return;

  const placement = computePlacement(layer, frame.width, frame.height, resolved.width, resolved.height);

  ctx.save();
  clipForWipe(ctx, layer, frame);
  ctx.globalAlpha = layer.opacity;
  ctx.translate(placement.centerX, placement.centerY);
  if (placement.rotationDeg !== 0) {
    ctx.rotate((placement.rotationDeg * Math.PI) / 180);
  }
  ctx.filter = cssFilter(layer.effects, frame.height);
  ctx.drawImage(
    resolved.source,
    -placement.width / 2,
    -placement.height / 2,
    placement.width,
    placement.height,
  );
  ctx.filter = 'none';
  ctx.restore();
  drawTemperature(ctx, layer, placement);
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
  ctx.globalAlpha = layer.opacity;
  ctx.font = `${text.fontWeight} ${fontSize}px "${text.fontFamily}", sans-serif`;
  ctx.textAlign = text.align;
  ctx.textBaseline = 'middle';
  ctx.translate(layer.transform.x * frame.width, layer.transform.y * frame.height);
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
