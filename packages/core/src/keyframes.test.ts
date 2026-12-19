import { describe, expect, it } from 'vitest';
import {
  animatedMask,
  animatedTransform,
  clampKeyframeValue,
  clampMaskKeyframeValue,
  evaluateKeyframeTrack,
  maskParamValue,
  removeKeyframe,
  sortedPoints,
  upsertKeyframe,
} from './keyframes.js';
import { createClip, type KeyframeTrack, type MaskInstance } from './project.js';

const SEC = 1_000_000;

function track(points: KeyframeTrack['points']): KeyframeTrack {
  return { param: 'positionX', points };
}

function createMask(overrides: Partial<MaskInstance> = {}): MaskInstance {
  return {
    id: 'msk_1',
    type: 'rectangle',
    points: [],
    position: { x: 0.5, y: 0.5 },
    size: { width: 0.6, height: 0.6 },
    rotationDeg: 0,
    feather: 0.05,
    expansion: 0,
    opacity: 1,
    inverted: false,
    keyframes: [],
    aiMaskRef: null,
    ...overrides,
  };
}

describe('蒙版参数关键帧', () => {
  it('按时间求值位置，未打关键帧的参数保持静态', () => {
    const mask = createMask({
      keyframes: [
        {
          param: 'positionX',
          points: [
            { tUs: 0, value: 0.2, interp: 'linear' },
            { tUs: 2 * SEC, value: 0.8, interp: 'linear' },
          ],
        },
      ],
    });
    expect(animatedMask(mask, 0).position.x).toBeCloseTo(0.2);
    expect(animatedMask(mask, SEC).position.x).toBeCloseTo(0.5);
    expect(animatedMask(mask, 2 * SEC).position.x).toBeCloseTo(0.8);
    expect(animatedMask(mask, SEC).size).toEqual({ width: 0.6, height: 0.6 });
    expect(animatedMask(mask, SEC).feather).toBe(0.05);
  });

  it('尺寸、羽化与旋转关键帧参与求值并夹取', () => {
    const mask = createMask({
      keyframes: [
        { param: 'sizeWidth', points: [{ tUs: 0, value: 1.4, interp: 'linear' }] },
        { param: 'feather', points: [{ tUs: 0, value: -0.2, interp: 'linear' }] },
        { param: 'rotation', points: [{ tUs: 0, value: 45, interp: 'linear' }] },
      ],
    });
    const animated = animatedMask(mask, SEC);
    expect(animated.size.width).toBe(1);
    expect(animated.feather).toBe(0);
    expect(animated.rotationDeg).toBe(45);
  });

  it('无关键帧时直接返回原蒙版引用，避免无谓复制', () => {
    const mask = createMask();
    expect(animatedMask(mask, SEC)).toBe(mask);
  });

  it('读取蒙版参数值并夹取扩展范围', () => {
    const mask = createMask({ expansion: -0.3 });
    expect(maskParamValue(mask, 'expansion')).toBe(-0.3);
    expect(clampMaskKeyframeValue('expansion', -5)).toBe(-1);
    expect(clampMaskKeyframeValue('opacity', 2)).toBe(1);
    expect(clampMaskKeyframeValue('rotation', 720)).toBe(720);
  });
});

describe('变换关键帧求值', () => {
  it('线性插值并在首尾点外夹取', () => {
    const value = track([
      { tUs: 0, value: 0.2, interp: 'linear' },
      { tUs: SEC, value: 0.8, interp: 'linear' },
    ]);
    expect(evaluateKeyframeTrack(value, -SEC)).toBe(0.2);
    expect(evaluateKeyframeTrack(value, 0)).toBe(0.2);
    expect(evaluateKeyframeTrack(value, SEC / 2)).toBeCloseTo(0.5);
    expect(evaluateKeyframeTrack(value, 2 * SEC)).toBe(0.8);
  });

  it('缓入按平方曲线，缓入缓出按 smoothstep', () => {
    const easeIn = track([
      { tUs: 0, value: 0, interp: 'easeIn' },
      { tUs: SEC, value: 1, interp: 'easeIn' },
    ]);
    expect(evaluateKeyframeTrack(easeIn, SEC / 2)).toBeCloseTo(0.25);

    const smooth = track([
      { tUs: 0, value: 0, interp: 'easeInOut' },
      { tUs: SEC, value: 1, interp: 'easeInOut' },
    ]);
    expect(evaluateKeyframeTrack(smooth, SEC / 2)).toBeCloseTo(0.5);
    expect(evaluateKeyframeTrack(smooth, SEC / 4)).toBeCloseTo(0.15625);
  });

  it('未排序的点也能正确求值', () => {
    const value = track([
      { tUs: SEC, value: 1, interp: 'linear' },
      { tUs: 0, value: 0, interp: 'linear' },
    ]);
    expect(evaluateKeyframeTrack(value, SEC / 2)).toBeCloseTo(0.5);
  });

  it('空轨迹返回 null，由调用方保留静态值', () => {
    expect(evaluateKeyframeTrack(track([]), 0)).toBeNull();
  });
});

describe('关键帧应用与编辑', () => {
  it('只覆盖有关键帧的参数，其余保持静态值', () => {
    const clip = createClip({ timelineStartUs: 0, durationUs: 2 * SEC });
    clip.transform = { x: 0.5, y: 0.5, scale: 0.5, rotationDeg: 10, opacity: 1 };
    clip.keyframes = [
      {
        param: 'positionX',
        points: [
          { tUs: 0, value: 0.1, interp: 'linear' },
          { tUs: SEC, value: 0.9, interp: 'linear' },
        ],
      },
      {
        param: 'opacity',
        points: [{ tUs: 0, value: 1.4, interp: 'linear' }],
      },
    ];

    const animated = animatedTransform(clip, SEC / 2);
    expect(animated.x).toBeCloseTo(0.5);
    expect(animated.y).toBe(0.5);
    expect(animated.scale).toBe(0.5);
    expect(animated.rotationDeg).toBe(10);
    // 关键帧透明度夹在 0~1。
    expect(animated.opacity).toBe(1);
  });

  it('同一时间重复添加关键帧会替换，并按时间排序', () => {
    let keyframes = upsertKeyframe([], 'positionX', SEC, 0.6);
    keyframes = upsertKeyframe(keyframes, 'positionX', 0, 0.2);
    keyframes = upsertKeyframe(keyframes, 'positionX', SEC, 0.8);
    expect(sortedPoints(keyframes[0]!).map((point) => point.value)).toEqual([0.2, 0.8]);
    // 不修改入参。
    expect(keyframes[0]!.points).toHaveLength(2);
  });

  it('删除最后一个点会一并移除空轨迹', () => {
    let keyframes = upsertKeyframe([], 'scale', SEC, 0.5);
    expect(keyframes).toHaveLength(1);
    keyframes = removeKeyframe(keyframes, 'scale', SEC);
    expect(keyframes).toHaveLength(0);
  });

  it('比例与不透明度夹取到合法范围', () => {
    expect(clampKeyframeValue('scale', 0)).toBe(0.05);
    expect(clampKeyframeValue('scale', 10)).toBe(4);
    expect(clampKeyframeValue('opacity', -1)).toBe(0);
    expect(clampKeyframeValue('positionX', 2)).toBe(1);
    expect(clampKeyframeValue('rotation', 720)).toBe(720);
  });
});
