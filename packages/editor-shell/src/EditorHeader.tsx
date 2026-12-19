import { activeSequence, formatTimecode, projectDurationUs } from '@videostudio/core';
import type { EditorSession, SaveStatus } from '@videostudio/editor-panels';
import { Button } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorMode } from '@videostudio/state';

const MODES: Array<{ id: EditorMode; label: string }> = [
  { id: 'basic', label: '基础模式' },
  { id: 'pro', label: '专业模式' },
];

const SAVE_LABELS: Record<SaveStatus, string> = {
  clean: '未修改',
  dirty: '未保存',
  saving: '保存中…',
  saved: '已保存',
  error: '保存失败',
};

function saveTone(status: SaveStatus): string {
  if (status === 'error') return 'warn';
  if (status === 'saved' || status === 'clean') return 'ok';
  return 'todo';
}

export interface EditorHeaderProps {
  session: EditorSession;
}

/** 顶栏：工程操作、保存状态、撤销重做、模式切换与导出入口。 */
export function EditorHeader({ session }: EditorHeaderProps): ReactElement {
  const store = session.store;
  const doc = useStore(store, (state) => state.doc);
  const sequence = activeSequence(doc);
  const mode = useStore(store, (state) => state.mode);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const canUndo = useStore(store, (state) => state.history.undo.length > 0);
  const canRedo = useStore(store, (state) => state.history.redo.length > 0);
  const sessionState = useStore(session.state);

  return (
    <header className="vs-header">
      <div className="vs-brand">
        <span className="vs-brand__mark">VS</span>
        <div style={{ minWidth: 0 }}>
          <div className="vs-brand__name">{doc.name}</div>
          <div className="vs-brand__meta">
            {formatTimecode(playheadUs, sequence.frameRate)} /{' '}
            {formatTimecode(projectDurationUs(doc), sequence.frameRate)}
          </div>
        </div>
      </div>

      <span className={`vs-status vs-status--${saveTone(sessionState.saveStatus)}`}>
        {SAVE_LABELS[sessionState.saveStatus]}
      </span>

      <div className="vs-header__spacer" />

      <Button variant="ghost" onClick={() => session.newProject()}>
        新建
      </Button>
      <Button variant="ghost" onClick={() => void session.openProject()}>
        打开
      </Button>
      <Button variant="ghost" onClick={() => void session.saveProject()}>
        保存
      </Button>
      <Button variant="ghost" onClick={() => void session.saveProjectAs()}>
        另存为
      </Button>
      <Button variant="ghost" onClick={() => session.setRecentOpen(true)}>
        最近
      </Button>
      <Button variant="ghost" onClick={() => session.openSettings()}>
        设置
      </Button>
      <Button variant="primary" onClick={() => session.setExportOpen(true)}>
        导出
      </Button>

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
