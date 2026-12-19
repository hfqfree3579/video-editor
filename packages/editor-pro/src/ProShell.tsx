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
 * 专业模式外壳：与基础模式共用同一会话、同一文档与同一命令；
 * 区别仅在布局密度与检查器信息量。
 */
export function ProShell({ session }: ShellProps): ReactElement {
  return (
    <div className="vs-body vs-body--pro" data-shell="pro">
      <Panel className="vs-area-resources" title="资源面板" hint="媒体 / 素材库">
        <MediaPanel session={session} />
      </Panel>

      <Panel className="vs-area-stage" title="预览" hint="画布">
        <PreviewPanel session={session} />
      </Panel>

      <Panel className="vs-area-inspector" as="aside" title="检查器" hint="全部参数">
        <InspectorPanel session={session} detailed />
      </Panel>

      <Panel className="vs-area-timeline" title="时间轴" hint="多轨">
        <TimelinePanel session={session} />
      </Panel>
    </div>
  );
}
