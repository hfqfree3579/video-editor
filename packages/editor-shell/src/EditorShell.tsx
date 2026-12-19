import {
  DndContext,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { activeSequence, snapToFrame } from '@videostudio/core';
import { BasicShell } from '@videostudio/editor-basic';
import {
  createEditorSession,
  ExportDialog,
  RecentProjectsDialog,
  SessionNotices,
  SettingsDialog,
} from '@videostudio/editor-panels';
import { ProShell } from '@videostudio/editor-pro';
import type { RuntimeAdapter } from '@videostudio/runtime';
import type { EditorStore } from '@videostudio/state';
import { useEffect, useMemo, type ErrorInfo, type ReactElement } from 'react';
import { useStore } from 'zustand';
import { EditorHeader } from './EditorHeader.js';
import { ErrorBoundary, describeUnknownError } from './ErrorBoundary.js';
import { useEditorShortcuts } from './useEditorShortcuts.js';

export interface EditorShellProps {
  store: EditorStore;
  runtime: RuntimeAdapter;
}

/**
 * 编辑器外壳：创建会话（媒体引擎 / 工程 IO / 导出），并决定渲染哪套布局。
 * 模式切换只改变布局，doc / 播放头 / 选中 / 缩放 / 撤销栈全部保留。
 * 素材 → 时间轴的拖拽由 dnd-kit 统一接管（跨面板拖拽需要共同的 DndContext）。
 */
export function EditorShell({ store, runtime }: EditorShellProps): ReactElement {
  const mode = useStore(store, (state) => state.mode);
  const session = useMemo(() => createEditorSession({ store, runtime }), [store, runtime]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  useEffect(() => () => session.dispose(), [session]);
  useEditorShortcuts(session);

  // 全局错误与未处理 Promise 拒绝统一落盘，避免只停在控制台。
  useEffect(() => {
    const onError = (event: ErrorEvent): void => {
      runtime.log({
        level: 'error',
        scope: 'ui',
        message: '未捕获错误',
        detail: { message: event.message, source: event.filename, line: event.lineno },
      });
    };
    const onRejection = (event: PromiseRejectionEvent): void => {
      runtime.log({
        level: 'error',
        scope: 'ui',
        message: '未处理的 Promise 拒绝',
        detail: { reason: describeUnknownError(event.reason).message },
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [runtime]);

  const handleBoundaryError = (error: Error, info: ErrorInfo): void => {
    runtime.log({
      level: 'error',
      scope: 'ui',
      message: '界面渲染异常',
      detail: { error: error.message, stack: error.stack, componentStack: info.componentStack },
    });
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const assetId = event.active.data.current?.assetId;
    const trackId = event.over?.data.current?.trackId;
    if (typeof assetId !== 'string' || typeof trackId !== 'string' || !event.over) return;
    const activator = event.activatorEvent as Partial<PointerEvent>;
    const startX = typeof activator.clientX === 'number' ? activator.clientX : 0;
    const pointerX = startX + event.delta.x;
    const state = store.getState();
    const track = activeSequence(state.doc).tracks.find((item) => item.id === trackId);
    if (track?.locked) {
      session.state.setState({ message: `轨道「${track.name}」已锁定，无法放入素材` });
      return;
    }
    // 落点时间 = 指针相对轨道左边缘的像素 / 缩放（px/s）。
    const timeUs = Math.max(0, ((pointerX - event.over.rect.left) / state.zoom) * 1_000_000);
    session.addAssetAt(assetId, trackId, snapToFrame(timeUs, activeSequence(state.doc).frameRate));
  };

  return (
    <ErrorBoundary onError={handleBoundaryError}>
      <div className={`vs-app vs-app--${mode}`} data-mode={mode}>
        <EditorHeader session={session} />
        <SessionNotices session={session} />
        <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={handleDragEnd}>
          {mode === 'basic' ? <BasicShell session={session} /> : <ProShell session={session} />}
        </DndContext>
        <ExportDialog session={session} />
        <SettingsDialog session={session} />
        <RecentProjectsDialog session={session} />
      </div>
    </ErrorBoundary>
  );
}
