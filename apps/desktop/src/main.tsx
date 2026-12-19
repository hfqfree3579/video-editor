import { createProject } from '@videostudio/core';
import { EditorShell } from '@videostudio/editor-shell';
import { createEditorStore } from '@videostudio/state';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@videostudio/ui/styles.css';
import './tailwind.css';
import { createDesktopRuntime } from './desktop-runtime.js';

const store = createEditorStore(createProject({ name: '未命名项目' }));
const runtime = createDesktopRuntime();

runtime.log({
  level: 'info',
  scope: 'bootstrap',
  message: '桌面运行时已就绪',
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
