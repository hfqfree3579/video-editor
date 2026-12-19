import { Button, Dialog, DialogContent } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

export interface RecentProjectsDialogProps {
  session: EditorSession;
}

/** 最近项目：列出本地设置中记录的真实路径；路径失效时由打开动作给出错误。 */
export function RecentProjectsDialog({ session }: RecentProjectsDialogProps): ReactElement {
  const state = useStore(session.state);
  const recent = state.settings?.recentProjects ?? [];
  const isWeb = session.runtime.kind === 'web';

  return (
    <Dialog open={state.recentOpen} onOpenChange={(open) => session.setRecentOpen(open)}>
      <DialogContent
        title="最近项目"
        description={
          isWeb
            ? '浏览器无法直接读取本地路径，请使用顶栏“打开”。'
            : '点击条目打开工程；路径失效时会提示重新打开。'
        }
        footer={
          <Button variant="ghost" onClick={() => session.setRecentOpen(false)}>
            关闭
          </Button>
        }
      >
        {recent.length === 0 ? (
          <p className="vs-empty">暂无最近项目</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {recent.map((path) => (
              <li key={path} className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded border border-white/10 bg-zinc-950/60 px-2 py-1.5 text-xs text-zinc-300">
                  {path}
                </code>
                <Button size="sm" onClick={() => void session.openRecentProject(path)}>
                  打开
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
