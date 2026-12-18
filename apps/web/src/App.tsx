import {
  addTrackCommand,
  createProject,
  fpsAsNumber,
  formatTimecode,
  projectDurationUs,
  type ProjectDoc,
} from '@videostudio/core';
import { createEditorStore, type EditorMode } from '@videostudio/state';
import { useStore } from 'zustand';
import type { ReactElement } from 'react';

// 阶段 0 骨架：store 在模块级创建一次；阶段 1 会移入应用级 Provider 并接入工程管理。
const editorStore = createEditorStore(createProject({ name: '未命名项目' }));

function trackSummary(doc: ProjectDoc): string {
  const video = doc.tracks.filter((track) => track.kind === 'video').length;
  const audio = doc.tracks.filter((track) => track.kind === 'audio').length;
  const clips = doc.tracks.reduce((total, track) => total + track.clips.length, 0);
  return `视频轨 ${video} · 音频轨 ${audio} · 片段 ${clips}`;
}

export function App(): ReactElement {
  const doc = useStore(editorStore, (state) => state.doc);
  const mode = useStore(editorStore, (state) => state.mode);
  const playheadUs = useStore(editorStore, (state) => state.playheadUs);
  const canUndo = useStore(editorStore, (state) => state.history.undo.length > 0);
  const canRedo = useStore(editorStore, (state) => state.history.redo.length > 0);

  const durationUs = projectDurationUs(doc);
  const fps = fpsAsNumber(doc.frameRate);
  const preset = doc.exportPresets[0];

  const setMode = (next: EditorMode): void => {
    editorStore.getState().setMode(next);
  };

  return (
    <div className={`app app--${mode}`}>
      <header className="app__header">
        <div className="brand">
          <span className="brand__mark">VS</span>
          <div>
            <div className="brand__name">VideoStudio</div>
            <div className="brand__stage">阶段 0 · 可运行骨架</div>
          </div>
        </div>

        <div className="mode-switch" role="group" aria-label="编辑模式">
          <button
            type="button"
            className={mode === 'basic' ? 'mode-switch__btn is-active' : 'mode-switch__btn'}
            onClick={() => setMode('basic')}
          >
            基础模式
          </button>
          <button
            type="button"
            className={mode === 'pro' ? 'mode-switch__btn is-active' : 'mode-switch__btn'}
            onClick={() => setMode('pro')}
          >
            专业模式
          </button>
        </div>
      </header>

      <main className="app__body">
        <section className="panel panel--stage">
          <div className="panel__title">预览区</div>
          <div className="stage-placeholder">
            <p>视频预览将在阶段 2 接入（Canvas 合成器 + 媒体解码）。</p>
            <p className="muted">当前界面不提供伪造的预览画面。</p>
          </div>
        </section>

        <aside className="panel panel--inspector">
          <div className="panel__title">工程信息</div>
          <dl className="kv">
            <dt>项目名称</dt>
            <dd>{doc.name}</dd>
            <dt>项目 ID</dt>
            <dd className="mono">{doc.id}</dd>
            <dt>画布</dt>
            <dd>
              {doc.canvas.width} × {doc.canvas.height}
            </dd>
            <dt>帧率</dt>
            <dd>
              {fps.toFixed(3).replace(/\.?0+$/, '')} fps（{doc.frameRate.num}/{doc.frameRate.den}）
            </dd>
            <dt>时长</dt>
            <dd>{formatTimecode(durationUs, doc.frameRate)}</dd>
            <dt>轨道</dt>
            <dd>{trackSummary(doc)}</dd>
          </dl>

          {mode === 'pro' && (
            <div className="pro-extra">
              <div className="panel__title">专业模式信息</div>
              <dl className="kv">
                <dt>schemaVersion</dt>
                <dd className="mono">{doc.schemaVersion}</dd>
                <dt>appVersion</dt>
                <dd className="mono">{doc.appVersion}</dd>
                <dt>音频</dt>
                <dd>
                  {doc.audio.sampleRate} Hz · {doc.audio.channels} 声道
                </dd>
                <dt>导出预设</dt>
                <dd>
                  {preset ? `${preset.name}（${preset.width}×${preset.height}）` : '无'}
                </dd>
              </dl>
              <ul className="track-list">
                {doc.tracks.map((track) => (
                  <li key={track.id}>
                    <span className="mono">#{track.index}</span> {track.name} · {track.clips.length} 片段
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </main>

      <section className="panel panel--toolbar">
        <div className="toolbar">
          <button
            type="button"
            className="btn"
            onClick={() => editorStore.getState().dispatch(addTrackCommand('video'))}
          >
            添加视频轨
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => editorStore.getState().dispatch(addTrackCommand('audio'))}
          >
            添加音频轨
          </button>
          <button
            type="button"
            className="btn"
            disabled={!canUndo}
            onClick={() => editorStore.getState().undo()}
          >
            撤销
          </button>
          <button
            type="button"
            className="btn"
            disabled={!canRedo}
            onClick={() => editorStore.getState().redo()}
          >
            重做
          </button>

          <div className="playhead">
            <label htmlFor="playhead">播放头</label>
            <input
              id="playhead"
              type="range"
              min={0}
              max={Math.max(durationUs, 1)}
              step={1000}
              value={playheadUs}
              disabled={durationUs === 0}
              onChange={(event) => editorStore.getState().setPlayhead(Number(event.target.value))}
            />
            <span className="mono">{formatTimecode(playheadUs, doc.frameRate)}</span>
          </div>
        </div>
      </section>

      <section className="panel panel--status">
        <div className="panel__title">能力状态（阶段 0 实测）</div>
        <table className="status-table">
          <thead>
            <tr>
              <th>能力</th>
              <th>状态</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>统一工程模型 + 校验</td>
              <td className="ok">已实现</td>
              <td>packages/core，含 schemaVersion 与迁移注册表</td>
            </tr>
            <tr>
              <td>命令系统 / 撤销重做</td>
              <td className="ok">已实现</td>
              <td>纯函数命令 + 事务组合并，含单测</td>
            </tr>
            <tr>
              <td>基础模式 / 专业模式切换</td>
              <td className="ok">已实现</td>
              <td>同一 store，切换不丢文档、播放头与选中状态</td>
            </tr>
            <tr>
              <td>媒体导入 / 视频预览</td>
              <td className="todo">阶段 2</td>
              <td>尚未实现，界面不提供假入口</td>
            </tr>
            <tr>
              <td>MP4 导出</td>
              <td className="todo">阶段 2</td>
              <td>依赖 FFmpeg 集成（阶段 3 固化分发）</td>
            </tr>
            <tr>
              <td>Windows 桌面打包</td>
              <td className="todo">阶段 3</td>
              <td>本机 Rust / MSVC / WebView2 已具备构建条件</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  );
}
