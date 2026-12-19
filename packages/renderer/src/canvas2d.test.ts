import { describe, expect, it } from 'vitest';
import { chromaKeyAlpha, parseHexColor } from './canvas2d.js';

const GREEN = { r: 0, g: 255, b: 0 };

describe('抠像颜色计算', () => {
  it('解析 #rrggbb，非法值返回 null', () => {
    expect(parseHexColor('#00ff00')).toEqual(GREEN);
    expect(parseHexColor('0000FF')).toEqual({ r: 0, g: 0, b: 255 });
    expect(parseHexColor('green')).toBeNull();
    expect(parseHexColor('#abc')).toBeNull();
  });

  it('键控颜色本身完全透明，色度差大的颜色保持不透明', () => {
    expect(chromaKeyAlpha(GREEN, GREEN, 0.12, 0)).toBe(0);
    expect(chromaKeyAlpha({ r: 255, g: 0, b: 0 }, GREEN, 0.12, 0)).toBe(1);
    expect(chromaKeyAlpha({ r: 0, g: 0, b: 255 }, GREEN, 0.12, 0)).toBe(1);
  });

  it('接近键控颜色的像素在融合区间内得到半透明', () => {
    const nearGreen = { r: 10, g: 245, b: 10 };
    const alpha = chromaKeyAlpha(nearGreen, GREEN, 0.02, 0.2);
    expect(alpha).toBeGreaterThan(0);
    expect(alpha).toBeLessThan(1);
  });

  it('提高相似度阈值会让同一像素变为全透明', () => {
    const nearGreen = { r: 10, g: 245, b: 10 };
    expect(chromaKeyAlpha(nearGreen, GREEN, 0.02, 0.2)).toBeGreaterThan(0);
    expect(chromaKeyAlpha(nearGreen, GREEN, 0.08, 0)).toBe(0);
  });
});
