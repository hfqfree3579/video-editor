import { BasicShell } from '@videostudio/editor-basic';
import { ProShell } from '@videostudio/editor-pro';
import type { RuntimeAdapter } from '@videostudio/runtime';
import type { EditorStore } from '@videostudio/state';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';
import { EditorHeader } from './EditorHeader.js';
import { StageOneSelfCheck } from './StageOneSelfCheck.js';
import { useEditorShortcuts } from './useEditorShortcuts.js';

export interface EditorShellProps {
  store: EditorStore;
  runtime: RuntimeAdapter;
}

/**
 * 编辑器外壳：决定渲染哪套布局，不做任何工程数据计算。
 * 模式切换只改变布局，doc / 播放头 / 选中 / 缩放 / 撤销栈全部保留。
 */
export function EditorShell({ store, runtime }: EditorShellProps): ReactElement {
  const mode = useStore(store, (state) => state.mode);
  useEditorShortcuts(store);

  return (
    <div className={`vs-app vs-app--${mode}`} data-mode={mode}>
      <EditorHeader store={store} />
      {mode === 'basic' ? <BasicShell store={store} /> : <ProShell store={store} />}
      <StageOneSelfCheck store={store} runtime={runtime} />
    </div>
  );
}
