import { activeSequence, fpsAsNumber, formatTimecode, projectDurationUs } from '@videostudio/core';
import { formatExportProgress, formatExportStatus, isExportActive } from '@videostudio/export';
import { Button, Dialog, DialogContent, Progress } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

export interface ExportDialogProps {
  session: EditorSession;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** 导出面板：真实状态、真实进度、可取消；能力边界在面板内明示。 */
export function ExportDialog({ session }: ExportDialogProps): ReactElement {
  const sessionState = useStore(session.state);
  const doc = useStore(session.store, (state) => state.doc);
  const durationUs = projectDurationUs(doc);
  const sequence = activeSequence(doc);
  const preset = doc.exportPresets[0];
  const exportState = sessionState.exportState;
  const active = isExportActive(exportState);

  return (
    <Dialog open={sessionState.exportOpen} onOpenChange={(open) => session.setExportOpen(open)}>
      <DialogContent
        title="导出视频"
        description={sessionState.exportCapabilityNote}
        footer={
          <>
            <Button
              variant="primary"
              onClick={() => void session.startExport()}
              disabled={active || durationUs === 0}
            >
              {exportState.status === 'idle' ? '开始导出' : '重新导出'}
            </Button>
            {active ? <Button onClick={() => session.cancelExport()}>取消导出</Button> : null}
            <Button variant="ghost" onClick={() => session.setExportOpen(false)} disabled={active}>
              关闭
            </Button>
          </>
        }
      >
        <dl className="vs-kv">
          <div className="vs-kv__row">
            <dt>时间线时长</dt>
            <dd className="vs-mono">{formatTimecode(durationUs, sequence.frameRate)}</dd>
          </div>
          <div className="vs-kv__row">
            <dt>目标分辨率</dt>
            <dd>{preset ? `${preset.width} × ${preset.height}` : '未设置'}</dd>
          </div>
          <div className="vs-kv__row">
            <dt>帧率</dt>
            <dd>{fpsAsNumber(sequence.frameRate).toFixed(2)} fps</dd>
          </div>
        </dl>

        <Progress value={exportState.progress} aria-label="导出进度" />
        <p className="vs-mono">
          {formatExportStatus(exportState)} · {formatExportProgress(exportState)}
        </p>

        {exportState.error ? <p className="vs-error">{exportState.error}</p> : null}
        {exportState.status === 'completed' ? (
          <div className="flex flex-col gap-1">
            <p className="vs-status vs-status--ok">
              输出：{exportState.outputName}
              {exportState.outputPath ? `（${exportState.outputPath}）` : '（已通过浏览器下载）'}
            </p>
            {exportState.encoder ? <p className="vs-empty">编码器：{exportState.encoder}</p> : null}
            {exportState.outputBytes !== null ? (
              <p className="vs-empty">文件大小：{formatBytes(exportState.outputBytes)}</p>
            ) : null}
          </div>
        ) : null}
        {exportState.warning ? <p className="vs-status vs-status--warn">{exportState.warning}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
