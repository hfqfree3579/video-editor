import type { ComponentProps, ReactElement } from 'react';
import { cn } from './lib/utils.js';

export function Input({ className, ...rest }: ComponentProps<'input'>): ReactElement {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-md border border-white/10 bg-zinc-950/60 px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:border-blue-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 disabled:opacity-50',
        className,
      )}
      {...rest}
    />
  );
}
