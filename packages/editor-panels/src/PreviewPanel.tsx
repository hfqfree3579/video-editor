import {
  activeSequence,
  findClip,
  formatTimecode,
  hasKeyframeTrack,
  projectDurationUs,
  upsertKeyframe,
  US_PER_SECOND,
  type Transform,
  type TransformKeyframeParam,
} from '@videostudio/core';
import { isExportActive } from '@videostudio/export';
import { drawFrame, evaluateFrame } from '@videostudio/renderer';
import { updateClipCommand } from '@videostudio/timeline';
import { Button } from '@videostudio/ui';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import { useStore } from 'zustand';
import {
  cursorFor,
  drawSelectionOverlay,
  HANDLE_RADIUS,
  hitTestLayer,
  layerBoxFor,
  moveTransform,
  ROTATE_HANDLE_OFFSET,
  rotateTransform,
  scaleTransform,
  type DragHandle,
  type LayerBox,
} from './preview-interaction.js';
import type { EditorSession } from './session.js';

export interface PreviewPanelProps {
  session: EditorSession;
  /** 专业模式展示更完整的工程信息。 */
  detailed?: boolean;
}

interface DragState {
  handle: DragHandle;
  clipId: string;
  startTransform: Transform;
  startBox: LayerBox;
  startX: number;
  startY: number;
  startAngle: number;
  groupId: string;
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
  const viewScaleRef = useRef(1);
  const dragRef = useRef<DragState | null>(null);
  const [quality, setQuality] = useState(1);
  const [actualSize, setActualSize] = useState(false);
  const previewVolume = useStore(session.state, (state) => state.previewVolume);

  // 画布显示尺寸变化时更新手柄缩放，避免每帧读取布局。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const update = (): void => {
      viewScaleRef.current = canvas.clientWidth > 0 ? canvas.width / quality / canvas.clientWidth : 1;
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [quality]);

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
      const frame = evaluateFrame(state.doc, state.playheadUs);
      const resolveSource = (assetId: string, clipId?: string) =>
        session.engine.resolveSource(assetId, clipId);
      drawFrame(ctx, frame, resolveSource);
      // 仅在暂停且未导出时叠加选框：浏览器导出会直接录制画布，选框不能进片。
      const selectedClipId = state.selection.clipId;
      const exporting = isExportActive(session.state.getState().exportState);
      if (selectedClipId && !state.isPlaying && !exporting) {
        drawSelectionOverlay(ctx, frame, selectedClipId, resolveSource, viewScaleRef.current);
      }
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

  const framePoint = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number; viewScale: number } => {
    const rect = event.currentTarget.getBoundingClientRect();
    const viewScale = rect.width > 0 ? sequence.width / rect.width : 1;
    return {
      x: rect.width > 0 ? ((event.clientX - rect.left) / rect.width) * sequence.width : 0,
      y: rect.height > 0 ? ((event.clientY - rect.top) / rect.height) * sequence.height : 0,
      viewScale,
    };
  };

  const selectedBox = (): { clipId: string; transform: Transform; box: LayerBox } | null => {
    const state = store.getState();
    const clipId = state.selection.clipId;
    if (!clipId) return null;
    const frame = evaluateFrame(state.doc, state.playheadUs);
    const layer = frame.layers.find((item) => item.clipId === clipId);
    if (!layer) return null;
    const box = layerBoxFor(layer, frame, (assetId, targetClipId) =>
      session.engine.resolveSource(assetId, targetClipId),
    );
    if (!box) return null;
    return { clipId, transform: layer.transform, box };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0) return;
    const state = store.getState();
    if (state.isPlaying || isExportActive(session.state.getState().exportState)) return;
    const target = selectedBox();
    if (!target) return;
    const point = framePoint(event);
    const handle = hitTestLayer(
      target.box,
      point.x,
      point.y,
      HANDLE_RADIUS * point.viewScale,
      ROTATE_HANDLE_OFFSET * point.viewScale,
    );
    if (!handle) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      handle,
      clipId: target.clipId,
      startTransform: { ...target.transform },
      startBox: target.box,
      startX: point.x,
      startY: point.y,
      startAngle: Math.atan2(point.y - target.box.centerY, point.x - target.box.centerX),
      groupId: `preview-${target.clipId}-${handle}`,
    };
    event.currentTarget.style.cursor = cursorFor(handle);
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    const point = framePoint(event);
    if (!drag) {
      const playing = store.getState().isPlaying;
      if (playing || isExportActive(session.state.getState().exportState)) {
        event.currentTarget.style.cursor = 'default';
        return;
      }
      const target = selectedBox();
      if (!target) {
        event.currentTarget.style.cursor = 'default';
        return;
      }
      const hover = hitTestLayer(
        target.box,
        point.x,
        point.y,
        HANDLE_RADIUS * point.viewScale,
        ROTATE_HANDLE_OFFSET * point.viewScale,
      );
      event.currentTarget.style.cursor = cursorFor(hover);
      return;
    }

    let transform: Transform;
    if (drag.handle === 'move') {
      transform = moveTransform(
        drag.startTransform,
        point.x - drag.startX,
        point.y - drag.startY,
        sequence.width,
        sequence.height,
      );
    } else if (drag.handle === 'rotate') {
      transform = rotateTransform(
        drag.startTransform,
        drag.startBox.centerX,
        drag.startBox.centerY,
        drag.startAngle,
        point.x,
        point.y,
      );
    } else {
      transform = scaleTransform(
        drag.startBox,
        drag.startTransform,
        drag.handle,
        point.x,
        point.y,
        sequence.width,
        sequence.height,
      );
    }

    const state = store.getState();
    const found = findClip(state.doc, drag.clipId);
    if (!found) return;
    const clip = found.clip;
    // 已有该参数的关键帧时，拖动写入当前播放头的关键帧，而不是改静态值。
    const keyTimeUs = Math.max(0, Math.min(clip.durationUs, state.playheadUs - clip.timelineStartUs));
    const params: TransformKeyframeParam[] =
      drag.handle === 'move'
        ? ['positionX', 'positionY']
        : drag.handle === 'rotate'
          ? ['rotation']
          : ['scale'];
    let keyframes = clip.keyframes;
    const nextTransform: Transform = { ...clip.transform };
    let touchedKeyframe = false;
    for (const param of params) {
      const value =
        param === 'positionX'
          ? transform.x
          : param === 'positionY'
            ? transform.y
            : param === 'scale'
              ? transform.scale
              : transform.rotationDeg;
      if (hasKeyframeTrack(clip, param)) {
        keyframes = upsertKeyframe(keyframes, param, keyTimeUs, value);
        touchedKeyframe = true;
      } else if (param === 'positionX') {
        nextTransform.x = transform.x;
      } else if (param === 'positionY') {
        nextTransform.y = transform.y;
      } else if (param === 'scale') {
        nextTransform.scale = transform.scale;
      } else {
        nextTransform.rotationDeg = transform.rotationDeg;
      }
    }

    try {
      state.dispatch(
        updateClipCommand(
          state.doc,
          drag.clipId,
          touchedKeyframe ? { transform: nextTransform, keyframes } : { transform: nextTransform },
          '调整画中画',
        ),
        { groupId: drag.groupId },
      );
    } catch {
      // 拖动过程中的非法值（如缩放过小）直接忽略，保留上一帧结果。
    }
    event.preventDefault();
  };

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!dragRef.current) return;
    dragRef.current = null;
    event.currentTarget.style.cursor = 'default';
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div className="vs-preview">
      <div className={`vs-preview__stage${actualSize ? ' is-actual' : ''}`}>
        <canvas
          ref={canvasRef}
          className={`vs-preview__canvas${actualSize ? ' is-actual' : ''}`}
          data-testid="preview-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={(event) => {
            if (!dragRef.current) event.currentTarget.style.cursor = 'default';
          }}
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
