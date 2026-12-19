import type { ReactElement, ReactNode } from 'react';

export { Button, buttonVariants } from './button.js';
export type { ButtonProps, ButtonSize, ButtonVariant } from './button.js';

export interface ToolbarProps {
  children: ReactNode;
  className?: string;
}

export function Toolbar({ children, className }: ToolbarProps): ReactElement {
  return <div className={['vs-toolbar', className].filter(Boolean).join(' ')}>{children}</div>;
}
