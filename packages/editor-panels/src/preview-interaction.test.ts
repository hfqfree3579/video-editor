import type { Transform } from '@videostudio/core';
import type { CompositionFrame, FrameLayer } from '@videostudio/renderer';
import { describe, expect, it } from 'vitest';
import {
  cursorFor,
  hitTestLayer,
  layerBoxFor,
  moveTransform,
  rotateTransform,
  scaleTransform,
  type LayerBox,
} from './preview-interaction.js';

const transform: Transform = { x: 0.5, y: 0.5, scale: 0.5, rotationDeg: 0, opacity: 1 };

function makeLayer(overrides: Partial<FrameLayer> = {}): FrameLayer {
  return {
    clipId: 'clp_1',
    trackId: 'trk_1',
    trackIndex: 0,
    kind: 'video',
    assetId: 'ast_1',
    transform,
    fit: 'contain',
    sourceTimeUs: 0,
    text: null,
    textAnimation: null,
    color: null,
    effects: [],
    masks: [],
    opacity: 1,
    wipeIn: 1,
    wipeOut: 1,
    ...overrides,
  };
}

function makeFrame(layer: FrameLayer): CompositionFrame {
  return {
    timeUs: 0,
    width: 200,
    height: 100,
    background: '#000000',
    layers: [layer],
    audio: [],
  };
}

const resolve = (): { source: CanvasImageSource; width: number; height: number } => ({
  source: {} as CanvasImageSource,
  width: 100,
  height: 50,
});

describe('画中画交互', () => {
  it('按素材与变换计算外框（contain 适配后再乘缩放）', () => {
    const layer = makeLayer();
    const box = layerBoxFor(layer, makeFrame(layer), resolve);
    expect(box).toEqual({ centerX: 100, centerY: 50, width: 100, height: 50, rotationDeg: 0 });
  });

  it('素材帧未就绪时不给出外框，避免误命中', () => {
    const layer = makeLayer();
    expect(layerBoxFor(layer, makeFrame(layer), () => null)).toBeNull();
  });

  it('命中四角、旋转手柄与内部移动', () => {
    const layer = makeLayer();
    const box = layerBoxFor(layer, makeFrame(layer), resolve)!;
    expect(hitTestLayer(box, 100, 50)).toBe('move');
    expect(hitTestLayer(box, 50, 25)).toBe('nw');
    expect(hitTestLayer(box, 150, 25)).toBe('ne');
    expect(hitTestLayer(box, 50, 75)).toBe('sw');
    expect(hitTestLayer(box, 150, 75)).toBe('se');
    expect(hitTestLayer(box, 100, 50 - 25 - 26)).toBe('rotate');
    expect(hitTestLayer(box, 5, 5)).toBeNull();
  });

  it('旋转后的外框按局部坐标命中', () => {
    const box: LayerBox = { centerX: 100, centerY: 50, width: 100, height: 50, rotationDeg: 90 };
    // 局部坐标 (50, 25) 旋转 90° 后落在画布中心左下方向。
    expect(hitTestLayer(box, 75, 100)).toBe('se');
    expect(hitTestLayer(box, 100, 50)).toBe('move');
  });

  it('拖动移动按画布尺寸归一化并夹在画布内', () => {
    const moved = moveTransform(transform, 20, 10, 200, 100);
    expect(moved.x).toBeCloseTo(0.6);
    expect(moved.y).toBeCloseTo(0.6);
    expect(moveTransform(transform, 1000, -1000, 200, 100)).toMatchObject({ x: 1, y: 0 });
  });

  it('角点缩放保持对角不动', () => {
    const box: LayerBox = { centerX: 100, centerY: 50, width: 100, height: 50, rotationDeg: 0 };
    const scaled = scaleTransform(box, transform, 'se', 200, 100, 200, 100);
    expect(scaled.scale).toBeCloseTo(0.75);
    // 左上角锚点 (50,25) 不变，新中心为 (125,62.5)。
    expect(scaled.x).toBeCloseTo(0.625);
    expect(scaled.y).toBeCloseTo(0.625);
  });

  it('旋转按指针绕中心的角度差累加并规范到 -180~180', () => {
    expect(rotateTransform(transform, 100, 50, 0, 100, 150).rotationDeg).toBe(90);
    // 170° 基础上逆时针 90° → 80°。
    expect(rotateTransform({ ...transform, rotationDeg: 170 }, 100, 50, 0, 100, 0).rotationDeg).toBe(80);
    // 170° 基础上顺时针 90° → 260° 规范为 -100°。
    expect(rotateTransform({ ...transform, rotationDeg: 170 }, 100, 50, 0, 100, 150).rotationDeg).toBe(
      -100,
    );
  });

  it('不同手柄给出对应光标', () => {
    expect(cursorFor('move')).toBe('move');
    expect(cursorFor('rotate')).toBe('grab');
    expect(cursorFor('se')).toBe('nwse-resize');
    expect(cursorFor('ne')).toBe('nesw-resize');
    expect(cursorFor(null)).toBe('default');
  });
});
