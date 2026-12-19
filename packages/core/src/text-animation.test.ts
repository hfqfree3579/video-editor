import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_ANIMATION,
  normalizeTextAnimation,
  textAnimationState,
  type TextAnimation,
} from './text-animation.js';

const SEC = 1_000_000;

describe('文字动画求值', () => {
  it('未配置或两侧为 none 时返回空动画', () => {
    expect(normalizeTextAnimation(null)).toBeNull();
    expect(normalizeTextAnimation(undefined)).toBeNull();
    expect(normalizeTextAnimation({ ...DEFAULT_TEXT_ANIMATION })).toBeNull();
  });

  it('夹取时长并忽略未知类型', () => {
    const normalized = normalizeTextAnimation({
      in: 'fade',
      out: 'spin' as TextAnimation['out'],
      durationUs: 9 * SEC,
    });
    expect(normalized).toEqual({ in: 'fade', out: 'none', durationUs: 2 * SEC });
  });

  it('淡入从 0 线性升到 1，淡出从尾部线性降到 0', () => {
    const animation: TextAnimation = { in: 'fade', out: 'fade', durationUs: SEC };
    expect(textAnimationState(animation, 0, 4 * SEC).alpha).toBe(0);
    expect(textAnimationState(animation, SEC / 2, 4 * SEC).alpha).toBeCloseTo(0.5, 5);
    expect(textAnimationState(animation, 2 * SEC, 4 * SEC).alpha).toBe(1);
    expect(textAnimationState(animation, 3.5 * SEC, 4 * SEC).alpha).toBeCloseTo(0.5, 5);
    expect(textAnimationState(animation, 4 * SEC, 4 * SEC).alpha).toBe(0);
  });

  it('上滑进入从下方偏移回到原位，上滑退出继续向上离开', () => {
    const enter: TextAnimation = { in: 'slide-up', out: 'none', durationUs: SEC };
    expect(textAnimationState(enter, 0, 3 * SEC).offsetY).toBeCloseTo(0.08, 5);
    expect(textAnimationState(enter, SEC / 2, 3 * SEC).offsetY).toBeCloseTo(0.04, 5);
    expect(textAnimationState(enter, SEC, 3 * SEC).offsetY).toBe(0);

    const exit: TextAnimation = { in: 'none', out: 'slide-up', durationUs: SEC };
    expect(textAnimationState(exit, 2 * SEC, 3 * SEC).offsetY).toBe(0);
    expect(textAnimationState(exit, 2.5 * SEC, 3 * SEC).offsetY).toBeCloseTo(-0.04, 5);
    expect(textAnimationState(exit, 3 * SEC, 3 * SEC).offsetY).toBeCloseTo(-0.08, 5);
  });

  it('下滑方向与上滑相反，且不改变不透明度', () => {
    const animation: TextAnimation = { in: 'slide-down', out: 'slide-down', durationUs: SEC };
    expect(textAnimationState(animation, 0, 2 * SEC)).toEqual({
      alpha: 1,
      offsetY: -0.08,
    });
    expect(textAnimationState(animation, 2 * SEC, 2 * SEC).offsetY).toBeCloseTo(0.08, 5);
  });

  it('动画时长不超过片段时长，超短片段仍返回有效值', () => {
    const animation: TextAnimation = { in: 'fade', out: 'none', durationUs: SEC };
    expect(textAnimationState(animation, 100_000, 200_000).alpha).toBeCloseTo(0.5, 5);
    expect(textAnimationState(animation, 0, 0).alpha).toBe(1);
  });

  it('播放头超出片段范围时夹取到端点', () => {
    const animation: TextAnimation = { in: 'fade', out: 'fade', durationUs: SEC };
    expect(textAnimationState(animation, -SEC, 2 * SEC).alpha).toBe(0);
    expect(textAnimationState(animation, 5 * SEC, 2 * SEC).alpha).toBe(0);
  });
});
