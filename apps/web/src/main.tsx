import { createProject } from '@videostudio/core';
import { EditorShell } from '@videostudio/editor-shell';
import { createWebRuntime } from '@videostudio/runtime';
import { createEditorStore } from '@videostudio/state';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@videostudio/ui/styles.css';
import './tailwind.css';

// 应用级 store 与运行时在此创建；工程管理与媒体引擎由 EditorShell 内的会话负责。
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
