import { createProject } from '@videostudio/core';
import { EditorShell } from '@videostudio/editor-shell';
import { createWebRuntime } from '@videostudio/runtime';
import { createEditorStore } from '@videostudio/state';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@videostudio/ui/styles.css';

// 阶段 1：应用级 store 与运行时在此创建；阶段 2 会接入项目管理（新建/打开/自动保存）。
const store = createEditorStore(createProject({ name: '未命名项目' }));
const runtime = createWebRuntime();

runtime.log({
  level: 'info',
  scope: 'bootstrap',
  message: 'Web 运行时已就绪',
  detail: { ...runtime.capabilities },
});

const container = document.getElementById('root');
if (!container) {
  throw new Error('找不到挂载节点 #root');
}

createRoot(container).render(
  <StrictMode>
    <EditorShell store={store} runtime={runtime} />
  </StrictMode>,
);
