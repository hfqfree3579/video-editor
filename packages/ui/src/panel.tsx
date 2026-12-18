import type { ReactElement, ReactNode } from 'react';

export interface PanelProps {
  title?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
  as?: 'section' | 'aside' | 'div';
}

export function Panel({ title, hint, children, className, as = 'section' }: PanelProps): ReactElement {
  const Tag = as;
  return (
    <Tag className={['vs-panel', className].filter(Boolean).join(' ')}>
      {title ? (
        <div className="vs-panel__head">
          <span className="vs-panel__title">{title}</span>
          {hint ? <span className="vs-panel__hint">{hint}</span> : null}
        </div>
      ) : null}
      {children}
    </Tag>
  );
}

export interface PlaceholderProps {
  /** 明确的“尚未实现”说明，禁止用来伪装功能。 */
  text: string;
  /** 计划实现该功能的阶段。 */
  stage: string;
  minHeight?: number;
}

export function Placeholder({ text, stage, minHeight = 200 }: PlaceholderProps): ReactElement {
  return (
    <div className="vs-placeholder" style={{ minHeight }}>
      <p>{text}</p>
      <p className="vs-placeholder__stage">计划阶段：{stage}</p>
    </div>
  );
}

export interface KeyValueProps {
  items: Array<{ label: string; value: ReactNode; mono?: boolean }>;
}

export function KeyValue({ items }: KeyValueProps): ReactElement {
  return (
    <dl className="vs-kv">
      {items.map((item) => (
        <div className="vs-kv__row" key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono ? 'vs-mono' : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface StatusDotProps {
  tone: 'ok' | 'todo' | 'warn';
  children: ReactNode;
}

export function StatusDot({ tone, children }: StatusDotProps): ReactElement {
  return <span className={`vs-status vs-status--${tone}`}>{children}</span>;
}
