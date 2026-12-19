import {
  InspectorPanel,
  MediaPanel,
  PreviewPanel,
  TimelinePanel,
  type EditorSession,
} from '@videostudio/editor-panels';
import { Panel } from '@videostudio/ui';
import type { ReactElement } from 'react';

export interface ShellProps {
  session: EditorSession;
}

/**
 * 基础模式外壳：只负责布局。所有面板共用同一会话与命令系统。
 */
export function BasicShell({ session }: ShellProps): ReactElement {
  return (
    <div className="vs-body vs-body--basic" data-shell="basic">
      <Panel className="vs-area-resources" title="媒体" hint="导入与素材库">
        <MediaPanel session={session} />
      </Panel>

      <Panel className="vs-area-stage" title="预览">
        <PreviewPanel session={session} />
      </Panel>

      <Panel className="vs-area-inspector" as="aside" title="属性" hint="常用参数">
        <InspectorPanel session={session} />
      </Panel>

      <Panel className="vs-area-timeline" title="时间轴" hint="拖拽 / 裁剪 / 分割">
        <TimelinePanel session={session} />
      </Panel>
    </div>
  );
}
