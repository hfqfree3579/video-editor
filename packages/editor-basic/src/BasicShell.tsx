import { formatTimecode, fpsAsNumber, projectDurationUs } from '@videostudio/core';
import type { EditorStore } from '@videostudio/state';
import { KeyValue, Panel, Placeholder } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';

export interface ShellProps {
  store: EditorStore;
}

/**
 * 基础模式外壳：只做布局与信息呈现，不持有工程数据副本、不绕开命令系统。
 * 面板内容尚未实现的部分必须以 Placeholder 明示阶段，不放假按钮。
 */
export function BasicShell({ store }: ShellProps): ReactElement {
  const doc = useStore(store, (state) => state.doc);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const durationUs = projectDurationUs(doc);

  return (
    <div className="vs-body vs-body--basic" data-shell="basic">
      <Panel className="vs-area-resources" title="媒体" hint="基础入口">
        <Placeholder
          text="素材导入、音频、文字与模板入口将在阶段 2 接入。"
          stage="阶段 2"
          minHeight={160}
        />
      </Panel>

      <Panel className="vs-area-stage" title="预览">
        <Placeholder
          text="画布预览与播放控制将在阶段 2 接入（Canvas 合成器）。"
          stage="阶段 2"
          minHeight={240}
        />
      </Panel>

      <Panel className="vs-area-inspector" as="aside" title="属性" hint="简化参数">
        <KeyValue
          items={[
            {
              label: '帧率',
              value: `${fpsAsNumber(doc.frameRate)
                .toFixed(3)
                .replace(/\.?0+$/, '')} fps`,
            },
            { label: '时长', value: formatTimecode(durationUs, doc.frameRate), mono: true },
            { label: '播放头', value: formatTimecode(playheadUs, doc.frameRate), mono: true },
          ]}
        />
        <p className="vs-empty">选中片段后可在此快速调整位置、缩放与音量（阶段 2）。</p>
      </Panel>

      <Panel className="vs-area-timeline" title="时间轴" hint="简化视图">
        <Placeholder text="片段拖拽、裁剪、分割与吸附将在阶段 2 接入。" stage="阶段 2" minHeight={120} />
      </Panel>
    </div>
  );
}
