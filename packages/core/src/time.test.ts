import { describe, expect, it } from 'vitest';
import {
  FPS,
  US_PER_SECOND,
  formatTimecode,
  frameAt,
  frameCountForDuration,
  frameDurationUs,
  snapToFrame,
  timeAtFrame,
  type Rational,
} from './time.js';

const RATES: Array<[string, Rational]> = [
  ['23.976', FPS.FILM_23_976],
  ['29.97', FPS.NTSC_29_97],
  ['59.94', FPS.NTSC_59_94],
  ['25', FPS.PAL_25],
  ['30', FPS.FPS_30],
  ['60', FPS.FPS_60],
];

describe('帧率与帧号换算', () => {
  it.each(RATES)('%s：帧号与时间可往返（0~600 帧）', (_label, fps) => {
    for (let frame = 0; frame <= 600; frame += 1) {
      const us = timeAtFrame(frame, fps);
      expect(frameAt(us, fps)).toBe(frame);
    }
  });

  it.each(RATES)('%s：timeAtFrame 单调递增', (_label, fps) => {
    let previous = -1;
    for (let frame = 0; frame <= 300; frame += 1) {
      const us = timeAtFrame(frame, fps);
      expect(us).toBeGreaterThan(previous);
      previous = us;
    }
  });

  it.each(RATES)('%s：帧起点不晚于任意落入该帧的时刻', (_label, fps) => {
    for (let frame = 0; frame < 60; frame += 1) {
      const start = timeAtFrame(frame, fps);
      const end = timeAtFrame(frame + 1, fps);
      const middle = start + Math.floor((end - start) / 2);
      expect(frameAt(middle, fps)).toBe(frame);
      expect(timeAtFrame(frameAt(middle, fps), fps)).toBeLessThanOrEqual(middle);
      expect(snapToFrame(middle, fps)).toBe(start);
    }
  });

  it('23.976 的单帧时长约为 41708.33 微秒', () => {
    expect(frameDurationUs(FPS.FILM_23_976)).toBeCloseTo(41708.333, 2);
  });

  it('29.97 每秒对应 29 或 30 帧边界', () => {
    expect(frameAt(US_PER_SECOND, FPS.NTSC_29_97)).toBe(29);
    expect(timeAtFrame(30, FPS.NTSC_29_97)).toBe(1_001_000);
  });

  it('负数与零时刻归一到第 0 帧', () => {
    expect(frameAt(-5, FPS.FPS_30)).toBe(0);
    expect(timeAtFrame(-1, FPS.FPS_30)).toBe(0);
  });

  it('非法帧率抛出 RangeError', () => {
    expect(() => frameAt(0, { num: 0, den: 1 })).toThrow(RangeError);
    expect(() => timeAtFrame(0, { num: 30, den: 0 })).toThrow(RangeError);
  });
});

describe('时长与时间码', () => {
  it('总帧数为向上取整，不丢尾帧', () => {
    expect(frameCountForDuration(1_000_000, FPS.FPS_30)).toBe(30);
    expect(frameCountForDuration(1_000_001, FPS.FPS_30)).toBe(31);
    expect(frameCountForDuration(0, FPS.FPS_30)).toBe(0);
  });

  it('时间码按帧序号输出（非丢帧）', () => {
    expect(formatTimecode(0, FPS.FPS_30)).toBe('00:00:00:00');
    expect(formatTimecode(2 * US_PER_SECOND, FPS.FPS_30)).toBe('00:00:02:00');
    expect(formatTimecode(US_PER_SECOND, FPS.NTSC_29_97)).toBe('00:00:00:29');
  });
});
