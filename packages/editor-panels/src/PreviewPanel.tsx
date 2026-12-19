import { activeSequence, formatTimecode, projectDurationUs, US_PER_SECOND } from '@videostudio/core';
import { drawFrame, evaluateFrame } from '@videostudio/renderer';
import { Button } from '@videostudio/ui';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

export interface PreviewPanelProps {
  session: EditorSession;
}

/** 预览画布 + 播放控制：画面由 CompositionFrame 求值后绘制，播放头与时间轴共用 store。 */
export function PreviewPanel({ session }: PreviewPanelProps): ReactElement {
  const store = session.store;
  const doc = useStore(store, (state) => state.doc);
  const sequence = activeSequence(doc);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const isPlaying = useStore(store, (state) => state.isPlaying);
  const durationUs = projectDurationUs(doc);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [quality, setQuality] = useState(1);
  const [actualSize, setActualSize] = useState(false);
  const previewVolume = useStore(session.state, (state) => state.previewVolume);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.width = Math.max(1, Math.round(sequence.width * quality));
    canvas.height = Math.max(1, Math.round(sequence.height * quality));
    ctx.setTransform(quality, 0, 0, quality, 0, 0);

    const draw = (): void => {
      const state = store.getState();
      drawFrame(ctx, evaluateFrame(state.doc, state.playheadUs), (assetId) =>
        session.engine.resolveSource(assetId),
      );
    };

    // store 的播放头/文档变化都会触发重绘；播放中由引擎按 rAF 更新播放头。
    const unsubscribe = store.subscribe(draw);
    draw();
    session.attachPreviewCanvas(canvas);

    return () => {
      unsubscribe();
      session.attachPreviewCanvas(null);
    };
  }, [session, store, sequence.width, sequence.height, quality]);

  return (
    <div className="vs-preview">
      <div className={`vs-preview__stage${actualSize ? ' is-actual' : ''}`}>
        <canvas
          ref={canvasRef}
          className={`vs-preview__canvas${actualSize ? ' is-actual' : ''}`}
          data-testid="preview-canvas"
        />
      </div>
      <div className="vs-toolbar vs-preview__controls">
        <Button variant="primary" onClick={() => session.togglePlayback()}>
          {isPlaying ? '暂停' : '播放'}
        </Button>
        <Button variant="ghost" onClick={() => session.stopPlayback()}>
          停止
        </Button>
        <Button variant="ghost" aria-label="上一帧" onClick={() => session.stepFrame(-1)}>
          ◀帧
        </Button>
        <Button variant="ghost" aria-label="下一帧" onClick={() => session.stepFrame(1)}>
          帧▶
        </Button>
        <span className="vs-mono">
          {formatTimecode(playheadUs, sequence.frameRate)} /{' '}
          {formatTimecode(durationUs, sequence.frameRate)}
        </span>
        <input
          type="range"
          aria-label="播放头"
          min={0}
          max={Math.max(durationUs, 1)}
          step={Math.max(
            1,
            Math.round((US_PER_SECOND * sequence.frameRate.den) / sequence.frameRate.num),
          )}
          value={playheadUs}
          disabled={durationUs === 0}
          onChange={(event) => session.seekTo(Number(event.target.value))}
        />
        <label className="vs-toolbar vs-preview__volume">
          <span>音量</span>
          <input
            type="range"
            aria-label="预览音量"
            min={0}
            max={1}
            step={0.01}
            value={previewVolume}
            onChange={(event) => session.setPreviewVolume(Number(event.target.value))}
          />
          <span className="vs-mono">{Math.round(previewVolume * 100)}%</span>
        </label>
        <select
          className="vs-input"
          aria-label="预览质量"
          value={quality}
          onChange={(event) => setQuality(Number(event.target.value))}
        >
          <option value={1}>完整</option>
          <option value={0.5}>1/2</option>
          <option value={0.25}>1/4</option>
        </select>
        <Button variant="ghost" onClick={() => setActualSize((value) => !value)}>
          {actualSize ? '适应窗口' : '实际尺寸'}
        </Button>
      </div>
    </div>
  );
}
