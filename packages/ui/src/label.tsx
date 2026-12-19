import * as LabelPrimitive from '@radix-ui/react-label';
import type { ComponentProps, ReactElement } from 'react';
import { cn } from './lib/utils.js';

export function Label({ className, ...rest }: ComponentProps<typeof LabelPrimitive.Root>): ReactElement {
  return (
    <LabelPrimitive.Root className={cn('text-xs font-medium text-zinc-400', className)} {...rest} />
  );
}
