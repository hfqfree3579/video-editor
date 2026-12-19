import { Button } from '@videostudio/ui';
import type { ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

export interface SessionNoticesProps {
  session: EditorSession;
}

/** 草稿恢复提示与全局消息：只展示真实状态，不用颜色代替文字。 */
export function SessionNotices({ session }: SessionNoticesProps): ReactElement | null {
  const state = useStore(session.state);
  if (!state.draft && !state.message) return null;

  return (
    <div className="vs-notices">
      {state.draft ? (
        <div className="vs-notice vs-notice--warn">
          <span>
            发现未保存草稿：{state.draft.name} · {state.draft.clipCount} 个片段 · 保存于{' '}
            {new Date(state.draft.savedAt).toLocaleString()}
          </span>
          <Button onClick={() => session.restoreDraft()}>恢复草稿</Button>
          <Button variant="ghost" onClick={() => session.discardDraft()}>
            忽略
          </Button>
        </div>
      ) : null}
      {state.message ? (
        <div className="vs-notice">
          <span>{state.message}</span>
          <button type="button" className="vs-mini-btn" onClick={() => session.dismissMessage()}>
            关闭
          </button>
        </div>
      ) : null}
    </div>
  );
}
