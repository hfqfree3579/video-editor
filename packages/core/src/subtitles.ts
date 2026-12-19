/**
 * SRT 字幕解析与序列化（纯函数）。
 * 时间统一为整数微秒；解析失败给出可读原因，不静默丢弃。
 */

import type { Us } from './time.js';

export interface SubtitleCue {
  /** 原始序号；序列化时重新编号。 */
  index: number | null;
  startUs: Us;
  endUs: Us;
  text: string;
}

export interface SrtParseResult {
  cues: SubtitleCue[];
  errors: string[];
}

const TIME_PATTERN = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/;

function parseTime(raw: string): Us | null {
  const match = TIME_PATTERN.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number((match[4] ?? '0').padEnd(3, '0'));
  if (minutes > 59 || seconds > 59) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1_000_000 + millis * 1_000;
}

/** 解析 SRT；容忍 CRLF、BOM、缺少序号，重叠/倒置时间会报错并跳过该条。 */
export function parseSrt(input: string): SrtParseResult {
  const errors: string[] = [];
  const cues: SubtitleCue[] = [];
  const normalized = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (normalized === '') return { cues, errors: ['文件为空'] };

  const blocks = normalized.split(/\n{2,}/);
  blocks.forEach((block, blockIndex) => {
    const lines = block.split('\n').filter((line) => line.trim() !== '');
    if (lines.length === 0) return;
    let cursor = 0;
    let index: number | null = null;
    if (/^\d+$/.test(lines[0]!.trim())) {
      index = Number(lines[0]!.trim());
      cursor = 1;
    }
    const timing = lines[cursor];
    if (!timing || !timing.includes('-->')) {
      errors.push(`第 ${blockIndex + 1} 块缺少时间轴`);
      return;
    }
    const [startRaw, endRaw] = timing.split('-->');
    const startUs = parseTime(startRaw ?? '');
    const endUs = parseTime(endRaw ?? '');
    if (startUs === null || endUs === null) {
      errors.push(`第 ${blockIndex + 1} 块时间格式非法：${timing.trim()}`);
      return;
    }
    if (endUs <= startUs) {
      errors.push(`第 ${blockIndex + 1} 块结束时间不晚于开始时间`);
      return;
    }
    const text = lines
      .slice(cursor + 1)
      .join('\n')
      .trim();
    if (text === '') {
      errors.push(`第 ${blockIndex + 1} 块没有字幕文本`);
      return;
    }
    cues.push({ index, startUs, endUs, text });
  });

  cues.sort((a, b) => a.startUs - b.startUs);
  return { cues, errors };
}

function formatTime(us: Us): string {
  const totalMs = Math.max(0, Math.round(us / 1_000));
  const millis = totalMs % 1_000;
  const totalSeconds = Math.floor(totalMs / 1_000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3_600);
  const pad = (value: number, length = 2): string => String(value).padStart(length, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

/** 生成标准 SRT 文本；用于导出字幕文件。 */
export function serializeSrt(cues: ReadonlyArray<Omit<SubtitleCue, 'index'>>): string {
  return cues
    .slice()
    .sort((a, b) => a.startUs - b.startUs)
    .map((cue, position) => {
      const text = cue.text.trim();
      return `${position + 1}\n${formatTime(cue.startUs)} --> ${formatTime(cue.endUs)}\n${text}\n`;
    })
    .join('\n');
}
