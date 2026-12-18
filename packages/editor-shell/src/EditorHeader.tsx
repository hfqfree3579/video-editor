import { formatTimecode, projectDurationUs } from '@videostudio/core';
import type { EditorStore, EditorMode } from '@videostudio/state';
import { Button } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';

const MODES: Array<{ id: EditorMode; label: string }> = [
  { id: 'basic', label: '基础模式' },
  { id: 'pro', label: '专业模式' },
];

export interface EditorHeaderProps {
  store: EditorStore;
}

export function EditorHeader({ store }: EditorHeaderProps): ReactElement {
  const doc = useStore(store, (state) => state.doc);
  const mode = useStore(store, (state) => state.mode);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const canUndo = useStore(store, (state) => state.history.undo.length > 0);
  const canRedo = useStore(store, (state) => state.history.redo.length > 0);

  return (
    <header className="vs-header">
      <div className="vs-brand">
        <span className="vs-brand__mark">VS</span>
        <div style={{ minWidth: 0 }}>
          <div className="vs-brand__name">{doc.name}</div>
          <div className="vs-brand__meta">
            {formatTimecode(playheadUs, doc.frameRate)} /{' '}
            {formatTimecode(projectDurationUs(doc), doc.frameRate)}
          </div>
        </div>
      </div>

      <div className="vs-header__spacer" />

      <Button
        variant="ghost"
        aria-label="撤销"
        disabled={!canUndo}
        onClick={() => store.getState().undo()}
      >
        撤销
      </Button>
      <Button
        variant="ghost"
        aria-label="重做"
        disabled={!canRedo}
        onClick={() => store.getState().redo()}
      >
        重做
      </Button>

      <div className="vs-mode-switch" role="group" aria-label="编辑模式">
        {MODES.map((item) => (
          <button
            key={item.id}
            type="button"
            className="vs-mode-switch__btn"
            aria-pressed={mode === item.id}
            onClick={() => store.getState().setMode(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </header>
  );
}
