import { Button } from '@videostudio/ui';
import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** 记录错误（由外壳注入 runtime.log，避免 UI 直接写文件）。 */
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 渲染错误边界：不让单个面板异常导致整窗白屏，同时给出可复制的错误信息。 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="vs-crash" role="alert">
        <h2 className="vs-crash__title">界面出现异常</h2>
        <p className="vs-empty">工程数据仍在内存中。可复制下方信息后重新加载界面。</p>
        <pre className="vs-crash__detail">{error.stack ?? error.message}</pre>
        <div className="vs-toolbar">
          <Button
            variant="primary"
            onClick={() => {
              this.setState({ error: null });
            }}
          >
            重试渲染
          </Button>
          <Button onClick={() => window.location.reload()}>重新加载</Button>
        </div>
      </div>
    );
  }
}

/** 供外壳捕获异步错误时复用。 */
export function describeUnknownError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
