import { formatTimecode, projectDurationUs } from '@videostudio/core';
import type { EditorStore } from '@videostudio/state';
import { KeyValue, Panel, Placeholder } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';

export interface ShellProps {
  store: EditorStore;
}

/**
 * 专业模式外壳：展示更细的工程信息与轨道结构。
 * 与基础模式共享同一 store / 同一 doc；切换模式不触发任何命令。
 */
export function ProShell({ store }: ShellProps): ReactElement {
  const doc = useStore(store, (state) => state.doc);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const zoom = useStore(store, (state) => state.zoom);
  const durationUs = projectDurationUs(doc);
  const preset = doc.exportPresets[0];

  return (
    <div className="vs-body vs-body--pro" data-shell="pro">
      <Panel className="vs-area-resources" title="资源面板" hint="媒体 / 效果 / 转场 / 文字">
        <Placeholder text="资源分类与拖放导入将在阶段 2 接入。" stage="阶段 2" minHeight={200} />
      </Panel>

      <Panel className="vs-area-stage" title="预览" hint="画布图层选择">
        <Placeholder text="画布预览、图层选择与拖动将在阶段 2 接入。" stage="阶段 2" minHeight={280} />
      </Panel>

      <Panel className="vs-area-inspector" as="aside" title="检查器" hint="全量参数">
        <KeyValue
          items={[
            { label: '工程版本', value: doc.schemaVersion, mono: true },
            { label: '程序版本', value: doc.appVersion, mono: true },
            { label: '画布', value: `${doc.canvas.width} × ${doc.canvas.height}` },
            { label: '帧率', value: `${doc.frameRate.num}/${doc.frameRate.den}`, mono: true },
            { label: '音频', value: `${doc.audio.sampleRate} Hz · ${doc.audio.channels} 声道` },
            { label: '时长', value: formatTimecode(durationUs, doc.frameRate), mono: true },
            { label: '播放头', value: formatTimecode(playheadUs, doc.frameRate), mono: true },
            { label: '缩放', value: `${zoom} px/s`, mono: true },
            {
              label: '导出预设',
              value: preset ? `${preset.name}（${preset.width}×${preset.height}）` : '无',
            },
          ]}
        />
        <div>
          <div className="vs-panel__title" style={{ marginBottom: 6 }}>
            轨道
          </div>
          {doc.tracks.length === 0 ? (
            <p className="vs-empty">暂无轨道</p>
          ) : (
            <ul className="vs-list">
              {doc.tracks.map((track) => (
                <li key={track.id}>
                  <span className="vs-mono">#{track.index}</span> {track.name} · {track.clips.length}{' '}
                  片段
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="vs-empty">变换、关键帧与效果参数将在阶段 2/4 接入。</p>
      </Panel>

      <Panel className="vs-area-timeline" title="时间轴" hint="多轨">
        <Placeholder
          text="多轨时间轴、波形与关键帧轨道将在阶段 2 接入。"
          stage="阶段 2"
          minHeight={140}
        />
      </Panel>
    </div>
  );
}
