import { describe, expect, it } from 'vitest';
import { parseSrt, serializeSrt } from './subtitles.js';

const SAMPLE = `1
00:00:01,000 --> 00:00:03,500
第一行
第二行

2
00:00:04,000 --> 00:00:05,250
第二条字幕
`;

describe('SRT 字幕', () => {
  it('解析多行文本、毫秒与 CRLF', () => {
    const result = parseSrt(SAMPLE.replace(/\n/g, '\r\n'));
    expect(result.errors).toEqual([]);
    expect(result.cues).toHaveLength(2);
    expect(result.cues[0]).toMatchObject({
      index: 1,
      startUs: 1_000_000,
      endUs: 3_500_000,
      text: '第一行\n第二行',
    });
    expect(result.cues[1]!.startUs).toBe(4_000_000);
  });

  it('缺少序号也能解析', () => {
    const result = parseSrt('00:00:00,500 --> 00:00:01,000\n无序号');
    expect(result.errors).toEqual([]);
    expect(result.cues[0]).toMatchObject({ index: null, startUs: 500_000, endUs: 1_000_000 });
  });

  it('拒绝倒置、非法时间与空文本，并给出块级错误', () => {
    const result = parseSrt(
      [
        '1',
        '00:00:05,000 --> 00:00:04,000',
        '倒置',
        '',
        '2',
        'xx --> yy',
        '坏时间',
        '',
        '3',
        '00:00:06,000 --> 00:00:07,000',
        '',
      ].join('\n'),
    );
    expect(result.cues).toHaveLength(0);
    expect(result.errors).toHaveLength(3);
  });

  it('序列化后重新解析时间与文本一致', () => {
    const text = serializeSrt([
      { startUs: 0, endUs: 1_500_000, text: 'A' },
      { startUs: 2_000_000, endUs: 3_001_000, text: 'B\nC' },
    ]);
    expect(text).toContain('00:00:00,000 --> 00:00:01,500');
    expect(text).toContain('00:00:03,001');
    const parsed = parseSrt(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.cues.map((cue) => cue.text)).toEqual(['A', 'B\nC']);
    expect(parsed.cues[1]!.endUs).toBe(3_001_000);
  });
});
