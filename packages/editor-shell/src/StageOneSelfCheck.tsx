import { addTrackCommand, formatTimecode, projectDurationUs } from '@videostudio/core';
import type { RuntimeAdapter } from '@videostudio/runtime';
import type { EditorStore } from '@videostudio/state';
import { Button, Toolbar } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';

export interface StageOneSelfCheckProps {
  store: EditorStore;
  runtime: RuntimeAdapter;
}

function capabilityText(runtime: RuntimeAdapter): string {
  const caps = runtime.capabilities;
  return [
    `运行时 ${runtime.kind}`,
    `文件系统访问 ${caps.fileSystemAccess ? '可用' : '降级'}`,
    `WebCodecs ${caps.webCodecs ? '可用' : '不可用'}`,
  ].join(' · ');
}

/**
 * 阶段 1 自检面板：验证命令系统、撤销重做、播放头与运行时能力探测已真实贯通。
 * 明确标注为临时面板，阶段 2 交付正式编辑器界面后移除。
 */
export function StageOneSelfCheck({ store, runtime }: StageOneSelfCheckProps): ReactElement {
  const doc = useStore(store, (state) => state.doc);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const durationUs = projectDurationUs(doc);

  return (
    <div className="vs-devpanel">
      <div className="vs-devpanel__title">阶段 1 自检（临时面板，阶段 2 移除）</div>
      <Toolbar>
        <Button onClick={() => store.getState().dispatch(addTrackCommand('video'))}>添加视频轨</Button>
        <Button onClick={() => store.getState().dispatch(addTrackCommand('audio'))}>添加音频轨</Button>

        <label className="vs-playhead">
          播放头
          <input
            type="range"
            aria-label="播放头"
            min={0}
            max={Math.max(durationUs, 1)}
            step={1000}
            value={playheadUs}
            disabled={durationUs === 0}
            onChange={(event) => store.getState().setPlayhead(Number(event.target.value))}
          />
          <span className="vs-mono">{formatTimecode(playheadUs, doc.frameRate)}</span>
        </label>

        <span className="vs-empty">{capabilityText(runtime)}</span>
      </Toolbar>
    </div>
  );
}
