import { activeSequence, projectDurationUs, US_PER_SECOND } from '@videostudio/core';
import type { EditorSession } from '@videostudio/editor-panels';
import { useEffect } from 'react';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

/**
 * 全局快捷键（V1 子集，见 docs/product-requirements.md §5）。
 * 只绑定已实现的操作：播放/暂停、撤销重做、按帧移动播放头、Home/End、保存、删除片段。
 */
export function useEditorShortcuts(session: EditorSession): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isEditableTarget(event.target)) return;
      const store = session.store;
      const state = store.getState();
      const mod = event.ctrlKey || event.metaKey;

      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        state.redo();
        return;
      }
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void session.saveProject();
        return;
      }
      if (mod && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void session.openProject();
        return;
      }
      if (mod && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        session.setExportOpen(true);
        return;
      }
      if (mod && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        session.copySelectedClip();
        return;
      }
      if (mod && event.key.toLowerCase() === 'v') {
        event.preventDefault();
        session.pasteClip();
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        session.togglePlayback();
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (!state.selection.clipId) return;
        event.preventDefault();
        session.deleteSelectedClip();
        return;
      }

      const frameRate = activeSequence(state.doc).frameRate;
      const frameUs = Math.round((US_PER_SECOND * frameRate.den) / frameRate.num);
      const step = event.shiftKey ? 10 : 1;

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        session.seekTo(
          state.playheadUs + (event.key === 'ArrowRight' ? frameUs * step : -frameUs * step),
        );
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        session.seekTo(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        session.seekTo(projectDurationUs(state.doc));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [session]);
}
