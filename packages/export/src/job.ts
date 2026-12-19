/**
 * 导出任务状态机：只描述状态与进度，不依赖 DOM。
 * 状态必须反映真实阶段；进度不可精确时用 progress = null 表示“不确定进度”。
 */

import type { Us } from '@videostudio/core';

export type ExportStatus =
  'idle' | 'preparing' | 'rendering' | 'finalizing' | 'completed' | 'failed' | 'canceled';

export interface ExportMeta {
  presetName: string;
  outputName: string;
  container: 'webm' | 'mp4';
  durationUs: Us;
}

export interface ExportState {
  status: ExportStatus;
  progress: number | null;
  renderedUs: Us;
  durationUs: Us;
  message: string;
  error: string | null;
  outputName: string | null;
  outputPath: string | null;
  /** 实际使用的编码器（FFmpeg 导出时由后端返回）。 */
  encoder: string | null;
  /** 导出成功但存在降级/跳过的说明。 */
  warning: string | null;
  /** 输出文件字节数；未知时为 null。 */
  outputBytes: number | null;
  startedAt: number | null;
  endedAt: number | null;
}

export function createExportState(): ExportState {
  return {
    status: 'idle',
    progress: null,
    renderedUs: 0,
    durationUs: 0,
    message: '尚未开始导出',
    error: null,
    outputName: null,
    outputPath: null,
    encoder: null,
    warning: null,
    outputBytes: null,
    startedAt: null,
    endedAt: null,
  };
}

export type ExportEvent =
  | { type: 'start'; meta: ExportMeta; now: number }
  | { type: 'rendering' }
  | { type: 'progress'; renderedUs: Us }
  | { type: 'finalizing' }
  | { type: 'completed'; outputName: string; outputPath: string | null; now: number }
  | { type: 'failed'; error: string; now: number }
  | { type: 'canceled'; now: number }
  | { type: 'reset' };

export function reduceExport(state: ExportState, event: ExportEvent): ExportState {
  switch (event.type) {
    case 'start':
      return {
        ...createExportState(),
        status: 'preparing',
        durationUs: event.meta.durationUs,
        message: `准备导出：${event.meta.presetName}`,
        outputName: event.meta.outputName,
        startedAt: event.now,
      };
    case 'rendering':
      if (state.status !== 'preparing' && state.status !== 'rendering') return state;
      return { ...state, status: 'rendering', message: '正在渲染', progress: 0 };
    case 'progress': {
      if (state.status !== 'rendering' && state.status !== 'preparing') return state;
      const renderedUs = Math.max(0, Math.min(event.renderedUs, state.durationUs));
      const progress = state.durationUs > 0 ? Math.min(1, renderedUs / state.durationUs) : null;
      return { ...state, status: 'rendering', renderedUs, progress, message: '正在渲染' };
    }
    case 'finalizing':
      if (state.status === 'completed' || state.status === 'failed' || state.status === 'canceled') {
        return state;
      }
      return { ...state, status: 'finalizing', message: '正在封装文件' };
    case 'completed':
      if (!isExportActive(state) && state.status !== 'finalizing') return state;
      return {
        ...state,
        status: 'completed',
        progress: 1,
        renderedUs: state.durationUs,
        message: '导出完成',
        outputName: event.outputName,
        outputPath: event.outputPath,
        endedAt: event.now,
      };
    case 'failed':
      return {
        ...state,
        status: 'failed',
        message: '导出失败',
        error: event.error,
        endedAt: event.now,
      };
    case 'canceled':
      return {
        ...state,
        status: 'canceled',
        message: '已取消导出',
        error: null,
        endedAt: event.now,
      };
    case 'reset':
      return createExportState();
    default:
      return state;
  }
}

export function isExportActive(state: ExportState): boolean {
  return state.status === 'preparing' || state.status === 'rendering' || state.status === 'finalizing';
}

/** 进度条文本：真实百分比；无法精确时明确写“进度不确定”，不伪造数字。 */
export function formatExportProgress(state: ExportState): string {
  if (state.progress === null) {
    return state.status === 'idle' ? '未开始' : '进度不确定';
  }
  return `${Math.round(state.progress * 100)}%`;
}

export function formatExportStatus(state: ExportState): string {
  switch (state.status) {
    case 'idle':
      return '未开始';
    case 'preparing':
      return '准备中';
    case 'rendering':
      return `渲染中 ${formatExportProgress(state)}`;
    case 'finalizing':
      return '封装中';
    case 'completed':
      return '已完成';
    case 'failed':
      return '失败';
    case 'canceled':
      return '已取消';
    default:
      return '未知';
  }
}
