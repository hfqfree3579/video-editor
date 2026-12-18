import { projectDurationUs, US_PER_SECOND } from '@videostudio/core';
import type { EditorStore } from '@videostudio/state';
import { useEffect } from 'react';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

/**
 * 全局快捷键（V1 子集，见 docs/product-requirements.md §5）。
 * 仅绑定已有真实行为的操作：撤销/重做、播放头按帧移动、Home/End。
 * 播放/保存/复制等属于阶段 2，未实现前不占用快捷键，避免"按了没反应"。
 */
export function useEditorShortcuts(store: EditorStore): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isEditableTarget(event.target)) return;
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

      const frameUs = Math.round((US_PER_SECOND * state.doc.frameRate.den) / state.doc.frameRate.num);
      const step = event.shiftKey ? 10 : 1;

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        state.setPlayhead(
          state.playheadUs + (event.key === 'ArrowRight' ? frameUs * step : -frameUs * step),
        );
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        state.setPlayhead(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        state.setPlayhead(projectDurationUs(state.doc));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [store]);
}
