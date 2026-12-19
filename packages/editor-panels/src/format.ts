import type { Us } from '@videostudio/core';

/** 时长展示：不足 1 小时用 MM:SS，否则 HH:MM:SS。 */
export function formatDuration(timeUs: Us): string {
  const totalSeconds = Math.max(0, Math.round(timeUs / 1_000_000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export const KIND_LABELS: Record<string, string> = {
  video: '视频',
  audio: '音频',
  image: '图片',
};
