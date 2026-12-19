import { describe, expect, it } from 'vitest';
import {
  createExportState,
  formatExportProgress,
  formatExportStatus,
  isExportActive,
  reduceExport,
  type ExportState,
} from './job.js';
import { pickWebmMimeType, WEBM_MIME_CANDIDATES } from './webm-recorder.js';

const meta = {
  presetName: 'MP4 · 1080p',
  outputName: '未命名项目.webm',
  container: 'webm' as const,
  durationUs: 10_000_000,
};

function started(): ExportState {
  return reduceExport(createExportState(), { type: 'start', meta, now: 1_000 });
}

describe('导出任务状态机', () => {
  it('开始导出进入准备态，进度为未知', () => {
    const state = started();
    expect(state.status).toBe('preparing');
    expect(state.progress).toBeNull();
    expect(formatExportProgress(state)).toBe('进度不确定');
    expect(isExportActive(state)).toBe(true);
  });

  it('渲染进度按真实已渲染时长换算并裁剪到 0~100%', () => {
    let state = reduceExport(started(), { type: 'rendering' });
    state = reduceExport(state, { type: 'progress', renderedUs: 2_500_000 });
    expect(state.progress).toBeCloseTo(0.25);
    expect(formatExportStatus(state)).toBe('渲染中 25%');

    state = reduceExport(state, { type: 'progress', renderedUs: 99_000_000 });
    expect(state.progress).toBe(1);
    expect(state.renderedUs).toBe(10_000_000);

    state = reduceExport(state, { type: 'progress', renderedUs: -5 });
    expect(state.renderedUs).toBe(0);
  });

  it('完成后写入输出信息，且后续进度事件不再改变状态', () => {
    let state = reduceExport(started(), { type: 'rendering' });
    state = reduceExport(state, { type: 'finalizing' });
    expect(state.status).toBe('finalizing');
    state = reduceExport(state, {
      type: 'completed',
      outputName: '输出.webm',
      outputPath: null,
      now: 2_000,
    });
    expect(state.status).toBe('completed');
    expect(state.outputName).toBe('输出.webm');
    expect(state.endedAt).toBe(2_000);
    expect(isExportActive(state)).toBe(false);

    const after = reduceExport(state, { type: 'progress', renderedUs: 1_000 });
    expect(after).toBe(state);
  });

  it('失败与取消保留可读原因', () => {
    const failed = reduceExport(started(), { type: 'failed', error: '没有可导出的内容', now: 2_000 });
    expect(failed.status).toBe('failed');
    expect(failed.error).toBe('没有可导出的内容');
    expect(formatExportStatus(failed)).toBe('失败');

    const canceled = reduceExport(started(), { type: 'canceled', now: 3_000 });
    expect(canceled.status).toBe('canceled');
    expect(formatExportProgress(canceled)).toBe('进度不确定');
    expect(reduceExport(canceled, { type: 'reset' }).status).toBe('idle');
  });
});

describe('WebM 编码选择', () => {
  it('按优先级选择第一个受支持的 MIME', () => {
    expect(pickWebmMimeType((mime) => mime.startsWith('video/webm;codecs=vp8'))).toBe(
      WEBM_MIME_CANDIDATES[1],
    );
    expect(pickWebmMimeType(() => true)).toBe(WEBM_MIME_CANDIDATES[0]);
    expect(pickWebmMimeType(() => false)).toBeNull();
  });
});
