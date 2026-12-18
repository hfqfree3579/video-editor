import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';

export type ButtonVariant = 'default' | 'primary' | 'ghost';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

/** 基础按钮：只负责样式与可访问性，不包含业务行为。 */
export function Button({ variant = 'default', className, type, ...rest }: ButtonProps): ReactElement {
  const classes = ['vs-btn', `vs-btn--${variant}`, className].filter(Boolean).join(' ');
  return <button type={type ?? 'button'} className={classes} {...rest} />;
}

export interface ToolbarProps {
  children: ReactNode;
  className?: string;
}

export function Toolbar({ children, className }: ToolbarProps): ReactElement {
  return <div className={['vs-toolbar', className].filter(Boolean).join(' ')}>{children}</div>;
}
